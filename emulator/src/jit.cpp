// Hot blocks become machine code. The compiler is written in Blood (emulator/blood). Here is what it needs from the core:
// memory for code, the slow paths, and the ops through which the interpreter enters and leaves compiled code.
// The interpreter stays complete. It runs cold code, every rare instruction, and every trap.
#include <errno.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/mman.h>
#if defined __APPLE__
#include <libkern/OSCacheControl.h>
#endif
#include "jit.h"  // written by `blood build --emit-header`

static struct { u64 pc, budget; const Op *from; u32 *site; } J;  // the order is part of jit.blood
static struct { u32 *code; u32 at, start; bool full, on; jit_Stubs stubs; jit_Env env; u64 n_code, n_words, n_link, n_enter; } jit;
static jit_Asm jit_asm;
constexpr u32 JIT_BYTES = 64 << 20;
static u32 jit_hot;  // a block runs this often before it is compiled
static Op follow_op, goto_op, trap_op;
static bool amo_exec(const Op *), cbo_zero_exec(u64, u32), fp_exec(const Op *), csr_exec(const Op *);

[[noreturn]] static void jit_die(const char *m) { fprintf(stderr, "scuba: block compiler: %s (%s)\n", m, blood_last_trap_msg() ? blood_last_trap_msg() : ""); abort(); }
// Memory for code is writable or executable for this thread, never both.
static void jit_open(bool write) {
#if defined __APPLE__
  pthread_jit_write_protect_np(!write);
#else
  if (mprotect(jit.code, JIT_BYTES, write ? PROT_READ | PROT_WRITE : PROT_READ | PROT_EXEC)) jit_die("the memory for code did not change its rights");
#endif
}
static void jit_fresh(u32 *p, u32 words) {
#if defined __APPLE__
  sys_icache_invalidate(p, words * 4);
#else
  __builtin___clear_cache((char *)p, (char *)(p + words));
#endif
}
static void jit_copy(u32 n) { mcpy(jit.code + jit.at, jit_asm.code, n * 4); jit_fresh(jit.code + jit.at, n); jit.at += n; jit.n_words += n; }
INLINE u32 jit_b(const u32 *from, const u32 *to) { return 0x14000000 | ((u32)(to - from) & 0x3ffffff); }

// ---- slow paths: called from compiled code ----
struct Loaded { u64 v, ok; };
INLINE void jit_kick() { if (UNLIKELY(E.kick)) { E.kick = 0; const i32 b = (i32)J.budget; if (b > 0) { E.adj += b; J.budget = 0; } } }
static Loaded jit_load(u64 va, u32 size) { if (!load_slow(va, size & 0xff)) return {0, 0}; if (!(size & 0x100)) jit_kick(); return {slow_val, 1}; }
static u64 jit_store(u64 va, u32 size, u64 v) { if (!store_slow(va, size, v)) return 0; jit_kick(); return 1; }
static u64 jit_helper(const Op *op) {
  switch (op->fn) {
    case OPC(amo): return amo_exec(op);
    case OPC(cbo_zero): return cbo_zero_exec(X(op->rs1) & ~63ull, op->aux);
    case OPC(fp):
      if (!S.fs_on) return fault(EXC_ILLEGAL, 0);
      return fp_exec(op) || fault(EXC_ILLEGAL, (u32)op->imm);
  }
  jit_die("an op without a helper");
}
static u64 jit_csr(const Op *op) { E.budget = (i32)J.budget - op->rs2; if (!csr_exec(op)) return 0; jit_kick(); return 1; }

// ---- ops for the compiler ----
static jit_Op jit_op(const Op &o) {
  const u8 rd = o.rd >> 3, a = o.rs1 >> 3, b = o.rs2 >> 3; jit_Op r = {jit_Code_Exit, rd, a, b, o.off, o.imm, o.aux, 0};
  switch (o.fn) {
#define K(op, to) case OPC(op): r.code = jit_Code_##to; break;
    K(li, Li) K(mv, Mv) K(auipc, Auipc) K(addi, Addi) K(slti, Slti) K(sltiu, Sltiu) K(xori, Xori) K(ori, Ori) K(andi, Andi) K(slli, Slli) K(srli, Srli) K(srai, Srai)
    K(addiw, Addiw) K(sextw, Sextw) K(slliw, Slliw) K(srliw, Srliw) K(sraiw, Sraiw) K(add, Add) K(sub, Sub) K(sll, Sll) K(slt, Slt) K(sltu, Sltu) K(xor_, Xor)
    K(srl, Srl) K(sra, Sra) K(or_, Or) K(and_, And) K(addw, Addw) K(subw, Subw) K(sllw, Sllw) K(srlw, Srlw) K(sraw, Sraw) K(mul, Mul) K(mulw, Mulw)
    K(mulhu, Mulhu) K(mulh, Mulh) K(mulhsu, Mulhsu) K(div, Div) K(divu, Divu) K(rem, Rem) K(remu, Remu) K(divw, Divw) K(divuw, Divuw) K(remw, Remw) K(remuw, Remuw)
    K(lb, Lb) K(lh, Lh) K(lw, Lw) K(ld, Ld) K(lbu, Lbu) K(lhu, Lhu) K(lwu, Lwu) K(sb, Sb) K(sh, Sh) K(sw, Sw) K(sd, Sd) K(flw, Flw) K(fld, Fld) K(fsw, Fsw) K(fsd, Fsd)
    K(amo, Helper) K(cbo_zero, Helper) K(fp, Helper) K(csr, Csr) K(cbo_nop, Nop)
#undef K
#define K(op, to) case OPC(op): r.code = jit_Code_##to; r.n = o.rd; break;
    K(beq, Beq) K(bne, Bne) K(beqz, Beqz) K(bnez, Bnez) K(blt, Blt) K(bge, Bge) K(bltu, Bltu) K(bgeu, Bgeu)
#undef K
#define K(op, to) case OPC(op): r.code = jit_Code_##to; r.n = o.rs2; r.rs1 = o.rs1; break;
    K(j, Jump) K(end, Jump) K(j_far, JumpFar) K(end_far, JumpFar) K(jal, Jal) K(jal_far, JalFar)
#undef K
    case OPC(jr): r.code = jit_Code_Jr; r.n = o.rs2; r.rd = 0; break;
    case OPC(jalr): r.code = jit_Code_Jalr; r.n = o.rs2; break;
  }
  return r;
}
/// The block at `h` ran often. Afterwards its first op enters the compiled code, or does nothing when the interpreter keeps the block.
static NOINLINE void jit_compile(Op *h) {
  static jit_Op ops[MAX_OPS + 4]; u32 n = 0; h->fn = OPC(plain);
  if (jit.at + sizeof jit_asm.code / 4 > JIT_BYTES / 4) { jit.full = true; return; }  // the next new block empties both caches
  for (const Op *o = h + 1;; o++) { ops[n] = jit_op(*o); if (n + 1 < MAX_OPS + 4) n++; const u32 f = o->fn; if (ops[n - 1].code == jit_Code_Exit || (f >= OPC(j) && f <= OPC(end_far))) break; }
  jit_asm.at = jit.at; const u32 w = jit_block(&jit_asm, &jit.env, &jit.stubs, ops, n, (u64)(h + 1)); if (blood_last_trap_code()) jit_die("a block did not compile"); if (!w) return;
  h->link = (const Op *)(jit.code + jit.at); h->fn = OPC(native); jit_open(true); jit_copy(w); jit_open(false); jit.n_code++;
}
static void jit_drop(const Op *h) { u32 *p = (u32 *)h->link; jit_open(true); *p = jit_b(p, jit.code + jit.stubs.stale); jit_fresh(p, 1); jit_open(false); }
static void jit_link(u32 *site, const Op *h) { const u32 *to = (const u32 *)h->link; jit_open(true); *site = jit_b(site, to); jit_fresh(site, 1); jit_open(false); jit.n_link++; }
static void jit_reset() { jit.at = jit.start; jit.full = false; }

extern "C" int32_t sc_jit(uint32_t visits) {
  jit.on = false; jit_hot = visits; if (!visits) return 0;
  if (!jit.code) {
#if defined __APPLE__
    void *p = mmap(nullptr, JIT_BYTES, PROT_READ | PROT_WRITE | PROT_EXEC, MAP_PRIVATE | MAP_ANON | MAP_JIT, -1, 0);
#else
    void *p = mmap(nullptr, JIT_BYTES, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
#endif
    if (p == MAP_FAILED) return -errno;
    jit.code = (u32 *)p; auto f = [](auto *q) { return (u64)(uptr)q; };
    jit.env = {f(&S), f(&J), f(&E.rt), f(&E.wt), f(&E.jc), f(jit_load), f(jit_store), f(jit_helper), f(jit_csr), f(&leave_op), f(&goto_op), f(&stale_op), f(&follow_op), f(&trap_op),
      (u32)offsetof(State, f), (u32)offsetof(State, fs_on), (u32)offsetof(State, fs_dirty), (u32)sizeof(Op)};
    follow_op.fn = OPC(follow); goto_op.fn = OPC(goto_pc); trap_op.fn = OPC(jit_trap);
    jit_asm.at = 0; const u32 w = jit_stubs(&jit_asm, &jit.env, &jit.stubs); if (!w || blood_last_trap_code()) jit_die("the shared code did not compile");
    jit_open(true); jit_copy(w); jit_open(false); jit.start = jit.at;
  }
  jit.on = true; return 0;
}
INLINE const Op *jit_enter(const Op *op, u64 pc, i32 budget) { J.pc = pc; J.budget = (u32)budget; return ((const Op *(*)(const void *))(jit.code + jit.stubs.enter))(op->link); }
