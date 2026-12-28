// Guest code -> decoded blocks, cached by physical address.
struct Block { u32 pa_off, next; const Op *ops; };  // pa_off: offset from RAM_BASE
constexpr u32 ARENA_OPS = 384 * 1024, MAX_BLOCKS = 96 * 1024, HASH_N = 65536, MAX_OPS = 64;
static Op arena[ARENA_OPS]; static u32 arena_n;
#if SC_WEB_JIT
// The last block touching each group bounds the search for a branch's physical page.
constexpr u32 GROUP_OPS = 8;
static u32 last_block[ARENA_OPS / GROUP_OPS];
#endif
static Block blocks[MAX_BLOCKS]; static u32 blocks_n = 1;  // 0 = none
static u32 bhash[HASH_N], page_blocks[MAX_PAGES];
static Op cross_ops[2][4]; static u32 cross_i;
static Op leave_op, stale_op;
// Mix in the page number so aligned targets on different pages need not evict one another.
INLINE u32 jump_slot(u64 pc) {
#if SC_WEB_JIT
  return (u32)((pc >> 1) ^ (pc >> 12)) & (JC_N - 1);
#else
  return (u32)(pc >> 1) & (JC_N - 1);
#endif
}
#if SC_JIT
#include "jit.cpp"
#define HEAD (jit.on ? 1u : 0u)  // with the compiler, the first op of a block counts how often it runs
#elif SC_WEB_JIT
using WebBlock = u64 (*)(u64 pc, i32 budget);
struct WebOp { Op op; const Op *guard; u32 slot; };
extern "C" u32 SC_IMPORT(host_compile)(const WebOp *, u32, u32, const State *, TlbE **);
static u32 web_hot, web_slots;
static u64 web_compiled, web_entered;
#define HEAD (web_hot && (!S.hle || S.priv == 0) ? 1u : 0u)
static_assert(sizeof(Op) == 16 && sizeof(TlbE) == 16 && offsetof(TlbE, add) == 8 && offsetof(decltype(E), wt) == 4 && TLB_N == 256);
static_assert(OP_li == 0 && OP_add == 17 && OP_mulw == 33 && OP_lb == 45 && OP_sd == 55 && OP_beq == 64 && OP_j == 72);
static_assert(offsetof(State, pc) == 512 && OP_jal == 73 && OP_end == 78 && OP_stale == 80);
static_assert(sizeof(WebOp) == 24 && offsetof(decltype(E), jc) == 8 && sizeof(JEntry) == 16 && JC_N == 1024);

static bool web_header(const Op *h) { return h->fn == OP_head || h->fn == OP_compiled || h->fn == OP_plain; }

// Same-page links survive remapping. Other predictions need a fresh PC, jump-cache and stale check on every execution.
static NOINLINE u32 web_compile(const Op *root, u64 pc) {
  static WebOp path[128];
  const Op *h = root;
  u32 n = 0;
  for (u32 depth = 0; ; depth++) {
    const Op *next = nullptr;
    for (const Op *o = h + 1; ; o++) {
      WebOp &step = path[n++];
      step = {*o, nullptr, 0};
      Op &p = step.op;
      p.aux = (u32)(uptr)o;
      if (n == 128) { p.fn = OP_plain; break; }
      if (o->fn <= OP_mulw || (o->fn >= OP_lb && o->fn <= OP_sd)) continue;
      if (o->fn < OP_beq || o->fn > OP_end_far || o->fn == OP_jalr) break;
      const bool branch = o->fn <= OP_bgeu;
      u64 to = pc + (u64)(i64)o->imm;
      if (branch && (u32)to != (u32)h->imm) continue;
      const bool linked = branch || o->fn == OP_j || o->fn == OP_jal || o->fn == OP_end;
      if (linked && o->link && web_header(o->link)) next = o->link;
      else {
        const u32 slot = jump_slot(o->fn == OP_jr ? (u32)h->imm : to);
        const JEntry &j = E.jc[slot];
        if (o->fn == OP_jr) to = j.pc;
        if (j.pc != JC_INVALID && j.pc == to && web_header(j.op)) {
          step.guard = next = j.op; step.slot = slot;
        }
      }
      if (!next || (depth >= 16 && next != root)) {
        next = nullptr;
        if (branch) continue;
        break;
      }
      pc = to;
      p.fn += next == root ? 256 : 128;
      break;
    }
    if (!next || next == root) break;
    h = next;
  }
  return host_compile(path, n, web_slots, &S, &E.rt);
}

// A warm head remembers where it went last. That is the way a compiled path follows, so a wrong guess costs time, never correctness.
static Op *web_last;
static i32 web_budget;  // not E.budget: that one is part of the guest's clock
static NOINLINE void web_try(Op *h, u64 pc) {
  const u32 slot = web_compile(h, pc);
  h->fn = slot ? OP_compiled : OP_plain;
  if (slot) { h->aux = slot; web_slots++; web_compiled++; }
}
static NOINLINE bool web_count(Op *h, u64 pc) {
  if (LIKELY(++h->aux < web_hot / 2)) return false;
  web_last->imm = (i32)pc; web_last = h;
  if (LIKELY(h->aux < web_hot)) return false;
  web_try(h, pc); return true;
}
// Outside the interpreter loop, so the loop keeps the machine code that it has without a compiler.
static NOINLINE const Op *web_enter(const Op *op, u64 pc, i32 budget) {
  web_last->imm = (i32)pc; web_last = &leave_op;
  do {
    web_entered++;
    const u64 r = ((WebBlock)(uptr)op->aux)(pc, budget);
    op = (const Op *)(uptr)(u32)r; budget = (i32)(r >> 32); pc = S.pc;
  } while (op->fn == OP_compiled);
  web_budget = budget; return op;
}
#else
constexpr u32 HEAD = 0;
#endif

static void cache_reset() {
  arena_n = 0; blocks_n = 1; mset(bhash, 0, sizeof bhash); mset(page_blocks, 0, sizeof page_blocks);
  for (u32 i = 0; i < ram_pages; i++) pflags[i] &= (u8)~SC_PAGE_CODE;
  for (auto &s : spaces) jc_clear(s);
#if SC_JIT
  jit_reset();
#elif SC_WEB_JIT
  web_slots = 0; web_last = &leave_op;
#endif
  E.n_flush++;
}
// Drop every block of a page. Its first op becomes `stale`, so any pointer to it re-resolves.
static NOINLINE void inval_page(u32 page) {
  for (u32 b = page_blocks[page]; b; b = blocks[b].next) {
#if SC_JIT
    if (blocks[b].ops->fn == OPC(native)) jit_drop(blocks[b].ops);
#endif
    const_cast<Op *>(blocks[b].ops)->fn = stale_op.fn;
    u32 h = (blocks[b].pa_off >> 1) & (HASH_N - 1);
    if (bhash[h] == b) bhash[h] = 0;
  }
  page_blocks[page] = 0; pflags[page] &= (u8)~SC_PAGE_CODE;
}

INLINE u32 bits(u32 v, int hi, int lo) { return (v >> lo) & ((1u << (hi - lo + 1)) - 1); }
INLINE i32 sx(u32 v, int b) { return (i32)(v << (32 - b)) >> (32 - b); }
INLINE u32 eR(u32 op, u32 f3, u32 f7, u32 rd, u32 a, u32 b) { return op | rd << 7 | f3 << 12 | a << 15 | b << 20 | f7 << 25; }
INLINE u32 eI(u32 op, u32 f3, u32 rd, u32 a, i32 imm) { return op | rd << 7 | f3 << 12 | a << 15 | (u32)imm << 20; }
INLINE u32 eS(u32 op, u32 f3, u32 a, u32 b, u32 imm) { return op | (imm & 31) << 7 | f3 << 12 | a << 15 | b << 20 | (imm >> 5) << 25; }
INLINE u32 eB(u32 f3, u32 a, u32 b, i32 i) { u32 m = (u32)i; return 0x63 | bits(m, 11, 11) << 7 | bits(m, 4, 1) << 8 | f3 << 12 | a << 15 | b << 20 | bits(m, 10, 5) << 25 | bits(m, 12, 12) << 31; }
INLINE u32 eJ(u32 rd, i32 i) { u32 m = (u32)i; return 0x6f | rd << 7 | bits(m, 19, 12) << 12 | bits(m, 11, 11) << 20 | bits(m, 10, 1) << 21 | bits(m, 20, 20) << 31; }

// Expand a 16-bit instruction to its 32-bit form. 0 = illegal.
static u32 rvc(u32 c) {
  u32 f3 = bits(c, 15, 13), rd = bits(c, 11, 7), r2 = bits(c, 6, 2), a = 8 + bits(c, 9, 7), b = 8 + bits(c, 4, 2);
  i32 imm6 = sx(bits(c, 12, 12) << 5 | r2, 6); u32 u;
  switch ((c & 3) << 3 | f3) {
    case 000: u = bits(c, 12, 11) << 4 | bits(c, 10, 7) << 6 | bits(c, 6, 6) << 2 | bits(c, 5, 5) << 3; return u ? eI(0x13, 0, b, 2, (i32)u) : 0;
    case 001: case 003: u = bits(c, 12, 10) << 3 | bits(c, 6, 5) << 6; return eI(f3 == 1 ? 0x07 : 0x03, 3, b, a, (i32)u);
    case 002: u = bits(c, 12, 10) << 3 | bits(c, 6, 6) << 2 | bits(c, 5, 5) << 6; return eI(0x03, 2, b, a, (i32)u);
    case 005: case 007: u = bits(c, 12, 10) << 3 | bits(c, 6, 5) << 6; return eS(f3 == 5 ? 0x27 : 0x23, 3, a, b, u);
    case 006: u = bits(c, 12, 10) << 3 | bits(c, 6, 6) << 2 | bits(c, 5, 5) << 6; return eS(0x23, 2, a, b, u);
    case 010: return eI(0x13, 0, rd, rd, imm6);
    case 011: return rd ? eI(0x1b, 0, rd, rd, imm6) : 0;
    case 012: return eI(0x13, 0, rd, 0, imm6);
    case 013:
      if (rd == 2) { i32 i = sx(bits(c, 12, 12) << 9 | bits(c, 6, 6) << 4 | bits(c, 5, 5) << 6 | bits(c, 4, 3) << 7 | bits(c, 2, 2) << 5, 10); return i ? eI(0x13, 0, 2, 2, i) : 0; }
      return imm6 ? (0x37 | rd << 7 | (u32)imm6 << 12) : 0;
    case 014: switch (bits(c, 11, 10)) {
      case 0: return eI(0x13, 5, a, a, (i32)((u32)imm6 & 63));
      case 1: return eI(0x13, 5, a, a, (i32)(((u32)imm6 & 63) | 0x400));
      case 2: return eI(0x13, 7, a, a, imm6);
      default: switch (bits(c, 12, 12) << 2 | bits(c, 6, 5)) {
        case 0: return eR(0x33, 0, 0x20, a, a, b); case 1: return eR(0x33, 4, 0, a, a, b);
        case 2: return eR(0x33, 6, 0, a, a, b); case 3: return eR(0x33, 7, 0, a, a, b);
        case 4: return eR(0x3b, 0, 0x20, a, a, b); case 5: return eR(0x3b, 0, 0, a, a, b); default: return 0; } }
    case 015: return eJ(0, sx(bits(c, 12, 12) << 11 | bits(c, 11, 11) << 4 | bits(c, 10, 9) << 8 | bits(c, 8, 8) << 10 | bits(c, 7, 7) << 6 | bits(c, 6, 6) << 7 | bits(c, 5, 3) << 1 | bits(c, 2, 2) << 5, 12));
    case 016: case 017: return eB(f3 & 1, a, 0, sx(bits(c, 12, 12) << 8 | bits(c, 11, 10) << 3 | bits(c, 6, 5) << 6 | bits(c, 4, 3) << 1 | bits(c, 2, 2) << 5, 9));
    case 020: return eI(0x13, 1, rd, rd, (i32)((u32)imm6 & 63));
    case 021: case 023: u = bits(c, 12, 12) << 5 | bits(c, 6, 5) << 3 | bits(c, 4, 2) << 6; return f3 == 3 && !rd ? 0 : eI(f3 == 1 ? 0x07 : 0x03, 3, rd, 2, (i32)u);
    case 022: u = bits(c, 12, 12) << 5 | bits(c, 6, 4) << 2 | bits(c, 3, 2) << 6; return rd ? eI(0x03, 2, rd, 2, (i32)u) : 0;
    case 024:
      if (!bits(c, 12, 12)) return r2 ? eR(0x33, 0, 0, rd, 0, r2) : rd ? eI(0x67, 0, 0, rd, 0) : 0;
      return r2 ? eR(0x33, 0, 0, rd, rd, r2) : rd ? eI(0x67, 0, 1, rd, 0) : 0x00100073;
    case 025: case 027: return eS(f3 == 5 ? 0x27 : 0x23, 3, 2, r2, bits(c, 12, 10) << 3 | bits(c, 9, 7) << 6);
    case 026: return eS(0x23, 2, 2, r2, bits(c, 12, 9) << 2 | bits(c, 8, 7) << 6);
  }
  return 0;
}

enum { D_OP = 0, D_END = 1, D_NOP = 2 };
// Decode one instruction. `at` is its byte offset in the block, `n` counts instructions so far including it.
static int decode1(u32 in, u32 raw, u32 len, u32 at, u32 n, u32 page_at, Op *o) {
  const u32 opc = in & 0x7f, rd = bits(in, 11, 7), f3 = bits(in, 14, 12), r1 = bits(in, 19, 15), r2 = bits(in, 24, 20), f7 = in >> 25;
  o->rd = (u8)(rd * 8); o->rs1 = (u8)(r1 * 8); o->rs2 = (u8)(r2 * 8); o->off = (u8)(at / 2); o->link = nullptr;
  const i32 ii = (i32)in >> 20;
#define SET(name) (o->fn = OPC(name), D_OP)
#define ALU_(name) (rd ? SET(name) : D_NOP)
#define ILL goto illegal
  switch (opc) {
    case 0x37: o->imm = (i32)(in & 0xfffff000); return ALU_(li);
    case 0x17: o->imm = (i32)(in & 0xfffff000); return ALU_(auipc);
    case 0x13:
      o->imm = ii;
      switch (f3) {
        case 0: return r1 ? (ii ? ALU_(addi) : ALU_(mv)) : ALU_(li);
        case 1: if (in >> 26) ILL; o->imm = ii & 63; return ALU_(slli);
        case 2: return ALU_(slti); case 3: return ALU_(sltiu); case 4: return ALU_(xori);
        case 5: o->imm = ii & 63; if ((in >> 26) == 0) return ALU_(srli); if ((in >> 26) == 0x10) return ALU_(srai); ILL;
        case 6: return ALU_(ori); default: return ALU_(andi);
      }
    case 0x1b:
      o->imm = ii;
      if (f3 == 0) return ii ? ALU_(addiw) : ALU_(sextw);
      o->imm = ii & 31;
      if (f3 == 1 && f7 == 0) return ALU_(slliw);
      if (f3 == 5 && f7 == 0) return ALU_(srliw);
      if (f3 == 5 && f7 == 0x20) return ALU_(sraiw);
      ILL;
    case 0x33:
      switch (f7 << 3 | f3) {
        case 0: return r1 ? ALU_(add) : (o->rs1 = o->rs2, ALU_(mv)); case 1: return ALU_(sll); case 2: return ALU_(slt); case 3: return ALU_(sltu);
        case 4: return ALU_(xor_); case 5: return ALU_(srl); case 6: return ALU_(or_); case 7: return ALU_(and_);
        case 0x100: return ALU_(sub); case 0x105: return ALU_(sra);
        case 8: return ALU_(mul); case 9: return ALU_(mulh); case 10: return ALU_(mulhsu); case 11: return ALU_(mulhu);
        case 12: return ALU_(div); case 13: return ALU_(divu); case 14: return ALU_(rem); case 15: return ALU_(remu);
      } ILL;
    case 0x3b:
      switch (f7 << 3 | f3) {
        case 0: return ALU_(addw); case 1: return ALU_(sllw); case 5: return ALU_(srlw); case 0x100: return ALU_(subw); case 0x105: return ALU_(sraw);
        case 8: return ALU_(mulw); case 12: return ALU_(divw); case 13: return ALU_(divuw); case 14: return ALU_(remw); case 15: return ALU_(remuw);
      } ILL;
    case 0x03:
      o->imm = ii;
      if (f3 == 7) ILL;
      if (!rd) { o->aux = 1u << (f3 & 3); return SET(load_x0); }
      switch (f3) { case 0: return SET(lb); case 1: return SET(lh); case 2: return SET(lw); case 3: return SET(ld); case 4: return SET(lbu); case 5: return SET(lhu); default: return SET(lwu); }
    case 0x23:
      o->imm = (i32)(in & 0xfe000000) >> 20 | (i32)rd;
      switch (f3) { case 0: return SET(sb); case 1: return SET(sh); case 2: return SET(sw); case 3: return SET(sd); } ILL;
    case 0x07: o->imm = ii; if (f3 == 2) return SET(flw); if (f3 == 3) return SET(fld); ILL;
    case 0x27: o->imm = (i32)(in & 0xfe000000) >> 20 | (i32)rd; if (f3 == 2) return SET(fsw); if (f3 == 3) return SET(fsd); ILL;
    case 0x63: {
      i32 d = sx(bits(in, 31, 31) << 12 | bits(in, 7, 7) << 11 | bits(in, 30, 25) << 5 | bits(in, 11, 8) << 1, 13);
      o->imm = d + (i32)at; o->rd = (u8)n;
      switch (f3) {
        case 0: return r2 ? SET(beq) : SET(beqz); case 1: return r2 ? SET(bne) : SET(bnez);
        case 4: return SET(blt); case 5: return SET(bge); case 6: return SET(bltu); case 7: return SET(bgeu);
      } ILL;
    }
    case 0x6f: {
      i32 d = sx(bits(in, 31, 31) << 20 | bits(in, 19, 12) << 12 | bits(in, 20, 20) << 11 | bits(in, 30, 21) << 1, 21);
      o->imm = d + (i32)at; o->rs1 = (u8)((at + len) / 2); o->rs2 = (u8)n;
      bool near = (u32)((i32)(page_at + at) + d) < PAGE;
      if (rd) (void)(near ? SET(jal) : SET(jal_far)); else (void)(near ? SET(j) : SET(j_far));
      return D_END;
    }
    case 0x67: if (f3) ILL; o->imm = ii; o->rs2 = (u8)n; o->aux = at + len; (void)(rd ? SET(jalr) : SET(jr)); return D_END;
    case 0x2f: {
      u32 f5 = f7 >> 2; o->imm = (i32)(f5 << 1 | (f3 == 3)); if (f3 != 2 && f3 != 3) ILL;
      if (f5 == 2 && r2) ILL;
      if (f5 > 4 && (f5 & 3)) ILL;
      return SET(amo);
    }
    case 0x0f:
      if (f3 == 0) return D_NOP;
      if (f3 == 1) { o->imm = (i32)(at + len); o->rs2 = (u8)n; SET(end_far); return D_END; }
      if (f3 == 2 && !rd) { o->aux = raw; if (ii == 4) return SET(cbo_zero); if (ii >= 0 && ii < 3) return SET(cbo_nop); }
      ILL;
    case 0x43: case 0x47: case 0x4b: case 0x4f: case 0x53:
      o->imm = (i32)in; return SET(fp);
    case 0x73:
      if (f3 == 4) ILL;
      if (f3) { o->imm = (i32)in; o->rs2 = (u8)n; o->aux = at + len; if ((u32)ii == 0x180u) { SET(csr_end); return D_END; } return SET(csr); }
      o->imm = (i32)(at + len); o->rs2 = (u8)n; o->aux = raw;
      if (f7 == 9 && !rd) { o->rs2 = (u8)(r2 * 8); o->rd = (u8)n; SET(sfence_vma); return D_END; }
      if (rd || r1) ILL;
      switch ((u32)ii) {
        case 0x000: SET(ecall); return D_END; case 0x001: SET(ebreak); return D_END;
        case 0x102: SET(sret_); return D_END; case 0x302: SET(mret_); return D_END; case 0x105: SET(wfi); return D_END;
      } ILL;
  }
illegal:
  o->imm = (i32)raw; SET(illegal); return D_END;
#undef SET
#undef ALU_
#undef ILL
}

// Decode the block at a RAM offset into `o`. Returns the op count, or 0 when the first instruction crosses the page.
static u32 decode_block(u32 off0, Op *o) {
  const u8 *p = ram + off0; const u32 room = PAGE - (off0 & (PAGE - 1));
  u32 at = 0, k = 0, n = 0;
  for (;;) {
    bool stop = at >= room || k >= MAX_OPS - 1 || at >= 252; u32 in = 0, raw = 0, len = 2;
    if (!stop) {
      u16 lo; mcpy(&lo, p + at, 2);
      if ((lo & 3) == 3) { if (at + 4 > room) { if (!n) return 0; stop = true; } else { mcpy(&in, p + at, 4); raw = in; len = 4; } }
      else { raw = lo; in = rvc(lo); if (!in) in = 0; }
    }
    if (stop) {
      Op &e = o[k++]; e = Op{}; e.imm = (i32)at; e.rs2 = (u8)n; e.off = (u8)(at / 2);
      e.fn = at < room ? OPC(end) : OPC(end_far); return k;
    }
    n++;
    int r = decode1(in, raw, len, at, n, off0 & (PAGE - 1), &o[k]);
    if (r != D_NOP) k++;
    at += len;
    if (r == D_END) return k;
  }
}

static NOINLINE const Op *decode_cross(u64 pc, u32 lo) {  // 4-byte instruction across two pages, never cached
  u64 pa2;
  if (!translate(pc + 2, ACC_X, S.priv, &pa2)) return nullptr;
  if (!in_ram(pa2, 2)) { fault(EXC_FETCH_ACCESS, pc + 2); return nullptr; }
  u16 hi; mcpy(&hi, ram + (pa2 - RAM_BASE), 2);
  Op *o = cross_ops[cross_i ^= 1]; u32 in = lo | (u32)hi << 16;
  int r = decode1(in, in, 4, 0, 1, (u32)pc & (PAGE - 1), o);
  if (r == D_END) { if (o->fn == OPC(jal)) o->fn = OPC(jal_far); else if (o->fn == OPC(j)) o->fn = OPC(j_far); return o; }
  Op &e = o[r == D_NOP ? 0 : 1]; e = Op{}; e.imm = 4; e.rs2 = 1; e.fn = OPC(end_far);
  return o;
}

// Block for a virtual PC under the current privilege, or nullptr with E.cause set.
static const Op *find_block(u64 pc) {
  u64 pa;
  if (!translate(pc, ACC_X, S.priv, &pa)) return nullptr;
  if (UNLIKELY(!in_ram(pa, 2))) { fault(EXC_FETCH_ACCESS, pc); return nullptr; }
  const u32 off = (u32)(pa - RAM_BASE), h = (off >> 1) & (HASH_N - 1), page = off / PAGE;
  u32 b = bhash[h];
  if (!b || blocks[b].pa_off != off) {
    if ((off & (PAGE - 1)) == PAGE - 2) { u16 lo; mcpy(&lo, ram + off, 2); if ((lo & 3) == 3) return decode_cross(pc, lo); }
#if SC_JIT
    if (jit.full) cache_reset();
#endif
    if (arena_n + MAX_OPS + 2 + HEAD > ARENA_OPS || blocks_n == MAX_BLOCKS) cache_reset();
    if (!(pflags[page] & SC_PAGE_CODE)) { pflags[page] |= SC_PAGE_CODE; if (pflags[page] & SC_PAGE_WMAP) { flush_wtlb(); pflags[page] &= (u8)~SC_PAGE_WMAP; } }
    Op *o = arena + arena_n;
#if SC_JIT || SC_WEB_JIT
    if (HEAD) { *o = Op{}; o->fn = OPC(head); }
#endif
    const u32 count = HEAD + decode_block(off, o + HEAD);
#if SC_WEB_JIT
    for (u32 i = arena_n / GROUP_OPS; i <= (arena_n + count - 1) / GROUP_OPS; i++) last_block[i] = blocks_n;
#endif
    arena_n += count;
    b = blocks_n++; blocks[b] = {off, page_blocks[page], o}; page_blocks[page] = b; bhash[h] = b; E.n_blocks++;
  }
  JEntry &j = E.jc[jump_slot(pc)]; j.pc = pc; j.op = blocks[b].ops;
#if SC_JIT
  j.code = j.op->fn == OPC(native) ? (const void *)j.op->link : (const void *)(jit.code + jit.stubs.goto_);
#endif
  return blocks[b].ops;
}

static u64 take_trap(u64 epc, u32 cause, u64 tval, bool irq);
// Next op for `pc`. Takes fetch traps as needed. S.pc holds the final PC.
static NOINLINE const Op *resolve(u64 pc) {
  for (int i = 0; i < 4; i++) {
    const Op *o = find_block(pc);
    if (LIKELY(o != nullptr)) { S.pc = pc; return o; }
    pc = take_trap(pc, E.cause, E.tval, false);
  }
  S.pc = pc; return &leave_op;  // trap vector itself faults: hand control back to the host
}
#if SC_WEB_JIT
static u32 page_of(const Op *o) {
  u32 b = last_block[(o - arena) / GROUP_OPS];
  while (blocks[b].ops > o) b--;
  return blocks[b].pa_off / PAGE;
}
#else
// Physical page of the block that holds `o`. Blocks lie in the arena in the order of their numbers.
static u32 page_of(const Op *o) { u32 lo = 0, hi = blocks_n; while (hi - lo > 1) { const u32 m = (lo + hi) / 2; if (blocks[m].ops <= o) lo = m; else hi = m; } return blocks[lo].pa_off / PAGE; }
#endif
// Taken branch without a link yet. Link only inside one page, virtual and physical: such a link stays right when the mapping changes.
static NOINLINE const Op *link_to(const Op *from, u64 pc) {
  u64 flushes = E.n_flush; const JEntry &j = E.jc[jump_slot(pc)];
  const Op *t = j.op;
  if (j.pc != pc) t = resolve(pc); else S.pc = pc;
  if (S.pc == pc && ((pc - (u64)(i64)from->imm) >> 12) == (pc >> 12) && flushes == E.n_flush && from >= arena && from < arena + ARENA_OPS && t >= arena && t < arena + ARENA_OPS && page_of(from) == page_of(t))
    const_cast<Op *>(from)->link = t;
  return t;
}
