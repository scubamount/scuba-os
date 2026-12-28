// scuba-os emulator core: one translation unit, C ABI in include/scuba.h.
#include "machine.h"
State S;
#include "mem.cpp"

// ---- dispatch: the same handlers, two shapes ----
#if SC_TAIL
#define OPC(n) op_##n
#define H(n, ...) static void op_##n(const Op *op, u64 pc, i32 budget);
#else
#define OPC(n) OP_##n
#define H(n, ...) OP_##n,
enum : u32 {
#endif
#include "exec.inc"
#undef H
#if !SC_TAIL
};
#endif

INLINE u64 mulhu64(u64 a, u64 b) {
  u64 al = (u32)a, ah = a >> 32, bl = (u32)b, bh = b >> 32, m = ah * bl + (al * bl >> 32);
  __asm__("" : "+r"(m));  // keeps LLVM from turning this into a call to __multi3
  u64 n = al * bh + (u32)m;
  return ah * bh + (m >> 32) + (n >> 32);
}
static bool irq_ready();
#include "decode.cpp"
#include "system.cpp"
#include "fp.cpp"

#define KICK { if (UNLIKELY(E.kick)) { E.kick = 0; if (budget > 0) { E.adj += budget; budget = 0; } } }
#define TRAP { budget -= (op->off >> 1) + 1; pc = take_trap(pc + ((u64)op->off << 1), E.cause, E.tval, false); GOTO_PC; }
#define FPCHECK { if (UNLIKELY(!S.fs_on)) { E.cause = EXC_ILLEGAL; E.tval = 0; TRAP; } }
#define GOTO_PC { if (UNLIKELY(budget <= 0)) { S.pc = pc; LEAVE; } const JEntry *j_ = &E.jc[jump_slot(pc)]; const Op *t_ = j_->op; if (UNLIKELY(j_->pc != pc)) { t_ = resolve(pc); pc = S.pc; } GOTO(t_); }
#define GOTO_RESOLVE { const Op *t_ = resolve(pc); pc = S.pc; GOTO(t_); }
#define LEAVE { E.budget = budget; return; }
#if SC_TAIL
#define GOTO(t) { const Op *n_ = (t); [[clang::musttail]] return n_->fn(n_, pc, budget); }
#define NEXT GOTO(op + 1)
#define H(n, ...) static void op_##n(const Op *op, u64 pc, i32 budget) __VA_ARGS__
#include "exec.inc"
static void exec(const Op *op, u64 pc, i32 budget) { op->fn(op, pc, budget); }
#else
#define GOTO(t) { op = (t); continue; }
#define NEXT { op++; continue; }
#define H(n, ...) case OP_##n: __VA_ARGS__
static NOINLINE void exec(const Op *op, u64 pc, i32 budget) {
  for (;;) switch (op->fn) {
#include "exec.inc"
    default: __builtin_unreachable();
  }
}
#endif

#include "devices.cpp"
#include "fdt.cpp"

// ---- API ----
static u32 host_ipt = 40;
static struct { u32 fb_w, fb_h, fb_off, flags; u64 disk_sectors[2]; u32 disk_ro[2]; } made;  // how the host built this machine. A snapshot cannot change it
#ifdef __wasm__
extern "C" u8 __heap_base;
static u8 *ram_place(u32) { return (u8 *)(((uptr)&__heap_base + 65535) & ~(uptr)65535); }
extern "C" void *memcpy(void *d, const void *s, size_t n) { __builtin_memcpy(d, s, n); return d; }  // bulk-memory lowers this to memory.copy
extern "C" void *memset(void *d, int c, size_t n) { __builtin_memset(d, c, n); return d; }
struct U128 { u64 lo, hi; };
extern "C" void __multi3(U128 *r, u64 al, u64 ah, u64 bl, u64 bh) { r->lo = al * bl; r->hi = mulhu64(al, bl) + al * bh + ah * bl; }  // SoftFloat needs it
extern "C" int memcmp(const void *x, const void *y, size_t n) { const u8 *a = (const u8 *)x, *b = (const u8 *)y; for (; n; n--, a++, b++) if (*a != *b) return *a - *b; return 0; }
#else
#include <sys/mman.h>
#ifdef RAM_PLACE
static u8 *ram_place(u32 n) { return (u8 *)RAM_PLACE(n); }
#else
static u8 *ram_place(u32 n) { void *p = mmap(nullptr, n, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0); return p == MAP_FAILED ? nullptr : (u8 *)p; }
#endif
#endif

extern "C" {
uint32_t sc_abi(void) { return SC_ABI_VERSION; }
uint32_t sc_heap_base(void) { return (u32)(uptr)ram_place(0); }
uint8_t *sc_ram(void) { return ram; }
uint8_t *sc_scratch(void) { return scratch; }
uint8_t *sc_page_flags(void) { return pflags; }
int32_t sc_init(uint32_t mib, uint32_t fb_w, uint32_t fb_h, uint32_t flags) {
  if (mib < 16 || mib > MAX_RAM_MIB || fb_w > 4096 || fb_h > 4096 || fb_w * fb_h * 4 > mib << 19) return -1;
  mset(&S, 0, sizeof S); mset(pflags, 0, sizeof pflags);
  ram_size = mib << 20; ram_pages = ram_size / PAGE; ram = ram_place(ram_size); if (!ram) return -2;
  S.ram_mib = mib; S.fb_w = fb_w; S.fb_h = fb_h; S.flags = flags; S.ipt = flags & SC_FLAG_VIRTUAL_CLOCK ? VIRT_IPT : host_ipt;
  S.fb_off = ram_size - ((fb_w * fb_h * 4 + 65535) & ~65535u); S.layout = SC_LAYOUT; made = {fb_w, fb_h, S.fb_off, flags, {}, {}};
  S.mtimecmp = S.stimecmp = S.resv = ~0ull; S.priv = 3; S.pc = RAM_BASE; S.mcounteren = 7;
  leave_op.fn = OPC(leave); stale_op.fn = OPC(stale);
  for (auto &v : slot_satp) v = ~0ull; slot_next = slot_cur = 0; hwip = 0; E = {};
  devices_init(); flush_all_spaces(); cache_reset(); update_mode(); return 0;
}
void sc_set_disk(uint32_t i, double bytes, uint32_t ro) { if (i < 2) { S.disk_sectors[i] = (u64)(bytes / 512); S.disk_ro[i] = ro; made.disk_sectors[i] = S.disk_sectors[i]; made.disk_ro[i] = ro; S.vd[DEV_VDA + i].feat |= 1u << 2 | 1u << 6 | 1u << 9 | (ro ? 1u << 5 : 0); } }
void sc_set_epoch_us(double us) { S.epoch_ns = (i64)(us * 1000) - (i64)get_time() * 100; }
void sc_set_ipt(uint32_t v) { host_ipt = v ? v : 1; }
uint8_t *sc_initrd_ptr(uint32_t len) { return ram + ((S.fb_off - 65536 - len) & ~(PAGE - 1)); }
int32_t sc_boot(uint32_t initrd_len, uint32_t cmdline_len, uint32_t seed_len) {
  if (cmdline_len > 2048 || seed_len > 256 || initrd_len > S.fb_off / 2) return -1;
  scratch[cmdline_len + seed_len] = 0; static u8 seed[256]; mcpy(seed, scratch + cmdline_len, seed_len); scratch[cmdline_len] = 0;
  const u32 dtb = S.fb_off - 65536, ird = (u32)(sc_initrd_ptr(initrd_len) - ram);
  build_fdt(ram + dtb, S.fb_off, RAM_BASE + ird, initrd_len, (const char *)scratch, seed, seed_len);
  for (u32 p = 0; p < ram_pages; p++) touch_page(p);
  S.hle = 1; S.priv = 1; S.medeleg = MEDELEG_OK; S.mideleg = MIDELEG_OK; S.menvcfg = 1ull << 63 | 0xf0; S.mcounteren = 7;
  S.x[10] = 0; S.x[11] = RAM_BASE + dtb; S.pc = RAM_BASE + 0x200000; update_mode(); return 0;
}
static u64 deadline() { u64 d = ~0ull; if (stce() && (S.mie & IP_STI)) d = S.stimecmp; if ((S.mie & IP_MTI) && S.mtimecmp < d) d = S.mtimecmp; return d; }
int32_t sc_run(double max_insns, double now_us) {
  const bool virt = S.flags & SC_FLAG_VIRTUAL_CLOCK; E.stop = 0;
  if (!virt) { u64 t = (u64)(now_us * (TICK_HZ / 1e6)), cur = get_time(); S.time_base = t > cur ? t : cur; S.time_insns = S.insns; S.ipt = host_ipt; }
  i64 left = (i64)max_insns; u64 skipped = 0; E.agent_out = 0; E.io = 0; devices_resume();
  while (left > 0) {
    if (io_full()) return SC_RUN_BUDGET;
    update_timers();
    const int i = irq_pick(); if (i >= 0) { S.wfi = 0; S.pc = take_trap(S.pc, (u32)i, 0, true); }
    const u64 dl = deadline(), t = get_time();
    if (S.wfi) {
      if (mip_eff() & S.mie) S.wfi = 0;
      else if (virt && !S.blk_inflight && !E.agent_out && dl != ~0ull) {  // jump to the next timer, at most 50 ms per call
        if (skipped > TICK_HZ / 20) return SC_RUN_BUDGET;
        if (dl > t) { skipped += dl - t; S.time_base = dl; S.time_insns = S.insns; } left -= 1000; continue; }
      else return SC_RUN_IDLE;
    }
    i64 n = left > 1 << 30 ? 1 << 30 : left;
    if (dl != ~0ull) { u64 dt = dl > t ? dl - t : 1; if (dt < (u64)n / S.ipt + 1) n = (i64)(dt * S.ipt) < n ? (i64)(dt * S.ipt) : n; }
    E.slice = E.budget = (i32)n; E.adj = 0; E.kick = 0;
    const Op *o = resolve(S.pc); exec(o, S.pc, (i32)n);
    const i64 done = (i64)E.slice - E.budget - E.adj; E.slice = E.budget = 0; E.adj = 0;
    S.insns += done > 0 ? (u64)done : 0; left -= done > 0 ? done : 1;
    if (E.stop) return E.stop;
  }
  return SC_RUN_BUDGET;
}
double sc_idle_us(void) { u64 d = deadline(), t = get_time(); return d == ~0ull ? -1.0 : d > t ? (double)(d - t) / (TICK_HZ / 1e6) : 0; }
uint32_t sc_console_in(uint32_t port, uint32_t len) {
  if (port > 1) return 0;
  Ring &r = S.rx[port]; u32 n = 0; while (n < len && r.w - r.r < 65536) r.b[r.w++ & 65535] = scratch[n++];
  con_pump(port); return n;
}
int32_t sc_input(uint32_t i, uint32_t type, uint32_t code, int32_t value) {
  if (i > 1 || S.inw[i] - S.inr[i] >= INQ) return -1;
  S.inq[i][S.inw[i]++ & (INQ - 1)] = {(u16)type, (u16)code, value}; if (type == 0) in_pump(i); return 0;
}
void sc_blk_done(uint32_t tag, uint32_t ok) { if (tag < 256 && breq[tag].used) blk_finish(tag, ok); }
uint32_t sc_blk_inflight(void) { return S.blk_inflight; }
int32_t sc_net_rx(uint32_t len) {
  VDev &d = S.vd[DEV_NET]; if (len > 2048 || !(d.status & 4) || !vq_pop(d, d.q[0])) return -1;
  static u8 b[2048 + 12]; mset(b, 0, 12); b[10] = 1; mcpy(b + 12, scratch, len); vq_push(d, d.q[0], ch.head, chain_in(b, len + 12)); return 0;
}
uint32_t sc_fb_offset(void) { return S.fb_off; }
uint32_t sc_fb_collect(void) {
  const u32 p0 = S.fb_off / PAGE, n = (S.fb_w * S.fb_h * 4 + PAGE - 1) / PAGE; u32 c = 0; mset(scratch, 0, (n + 7) / 8);
  for (u32 i = 0; i < n; i++) if (pflags[p0 + i] & SC_PAGE_DIRTY_FB) { pflags[p0 + i] &= (u8)~SC_PAGE_DIRTY_FB; scratch[i >> 3] |= (u8)(1u << (i & 7)); c++; }
  if (c) flush_wtlb();
  return c;
}
void sc_dirty_clear(void) { for (u32 i = 0; i < ram_pages; i++) pflags[i] &= (u8)~SC_PAGE_DIRTY_SNAP; flush_wtlb(); }
void sc_touch(uint32_t p) { if (p < ram_pages) touch_page(p); }
int32_t sc_page_zero(uint32_t p) {
  if (p >= ram_pages) return 0;
  typedef u64 v2 __attribute__((vector_size(16))); const v2 *q = (const v2 *)(ram + p * PAGE);  // SIMD128 on Wasm
  for (u32 i = 0; i < PAGE / 16; i += 4) { v2 o = q[i] | q[i + 1] | q[i + 2] | q[i + 3]; if (o[0] | o[1]) return 0; }
  return 1;
}
uint32_t sc_state_size(void) { return sizeof S; }
uint8_t *sc_state(void) { return (u8 *)&S; }
// The bytes in S can come from anywhere. Everything that later serves as an index, a size or a pointer is checked here.
static bool state_ok() {
  if (S.layout != SC_LAYOUT || S.ram_mib << 20 != ram_size || S.fb_w != made.fb_w || S.fb_h != made.fb_h || S.fb_off != made.fb_off || ((S.flags ^ made.flags) & ~SC_FLAG_NET)) return false;
  for (u32 i = 0; i < 2; i++) if (S.disk_sectors[i] != made.disk_sectors[i] || S.disk_ro[i] != made.disk_ro[i] || S.rx[i].w - S.rx[i].r > 65536 || S.inw[i] - S.inr[i] > INQ) return false;
  for (auto &d : S.vd) for (auto &q : d.q) if (q.num > 256 || (q.num & (q.num - 1))) return false;
  return S.ctrl_n <= 16 && S.ipt && S.priv <= 3 && S.priv != 2 && (S.mstatus >> 11 & 3) != 2;
}
int32_t sc_state_loaded(void) {
  if (!state_ok()) { mset(&S, 0, sizeof S); S.ipt = 1; S.priv = 3; S.pc = RAM_BASE; S.wfi = 1; S.ram_mib = ram_size >> 20; S.fb_off = made.fb_off; return -1; }  // nothing of it stays: a machine that sleeps for ever
  devices_identify(); S.pc &= ~1ull; S.sepc &= ~1ull; S.mepc &= ~1ull; S.x[0] = 0; S.frm &= 7; S.fflags &= 31; S.blk_inflight = 0;
  for (auto &v : slot_satp) v = ~0ull; slot_next = slot_cur = 0; flush_all_spaces(); set_satp(S.satp);
#if SC_JIT
  if (jit.on) cache_reset();  // A restored image never inherits compiled code or direct branches.
#elif SC_WEB_JIT
  cache_reset();
#endif
  for (auto &r : breq) r.used = 0;
  hwip = 0; update_timers(); plic_update(); return 0;
}
#if SC_WEB_JIT
// Blocks get their counters when they are decoded, so the ones from before must go.
void SC_EXPORT(sc_web_jit)(uint32_t visits) { web_hot = visits; cache_reset(); }
#endif
double sc_counter(uint32_t i) {
  switch (i) { case 0: return (double)S.insns; case 1: return (double)get_time(); case 2: return (double)E.n_blocks; case 3: return (double)E.n_flush; case 4: return (double)E.n_trap; case 5: return (double)E.n_irq; case 6: return (double)(u32)S.pc; case 7: return (double)E.n_walk;
#if SC_JIT
    case 8: return (double)jit.n_code; case 9: return (double)jit.n_enter;
#elif SC_WEB_JIT
    case 8: return (double)web_compiled; case 9: return (double)web_entered;
#endif
  }
  return 0;
}
}
