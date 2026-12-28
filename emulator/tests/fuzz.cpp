// Random guest programs on the interpreter and on compiled code. After every slice both must have the same registers, the same CPU and
// device state, and the same memory. Guest RAM stands between guard pages, so an access outside it stops the test.
// Usage: fuzz [seconds] [seed] [case]     A failure prints the seed and the case.
#ifndef __wasm__
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <sys/mman.h>
#include <time.h>
#include <vector>
static void *guarded(size_t n) { static char *all; const size_t g = 64 << 20; if (!all) { all = (char *)mmap(nullptr, n + 2 * g, PROT_NONE, MAP_PRIVATE | MAP_ANON, -1, 0); mprotect(all + g, n, PROT_READ | PROT_WRITE); } return all + g; }
#define RAM_PLACE(n) guarded(n)
#endif
#include "../src/core.cpp"
#ifndef __wasm__
extern "C" { void host_console_out(uint32_t, const uint8_t *, uint32_t) {} void host_net_tx(const uint8_t *, uint32_t) {} int32_t host_blk(uint32_t, uint32_t, uint32_t, const sc_seg *, uint32_t, uint32_t) { return -1; } }
#endif

static u64 seed; static u32 rnd(u32 n) { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; return (u32)((seed * 0x2545F4914F6CDD1Dull) >> 32) % n; }
static bool one_in(u32 n) { return rnd(n) == 0; }
constexpr u32 CODE = 0x2000, DATA = 0x10000, DATA_PAGES = 8, SAVE = 0x8000, HAND = 0x1000, ROOT = 0x20000; constexpr u64 VA = 0x40000000;
static void put32(u32 at, u32 v) { mcpy(ram + at, &v, 4); } static void put64(u32 at, u64 v) { mcpy(ram + at, &v, 8); }
static u32 reg() { static const u8 often[] = {8, 9, 10, 11, 12, 13, 14, 15}; return one_in(2) ? often[rnd(8)] : rnd(32); }
enum { M_BARE, S_PAGED, U_PAGED, MPRV, MODES };

/// One random instruction. Bit 0 to 1 are 3 when it has 32 bits.
static u32 insn(u32 at, u32 end) {
  const u32 rd = reg(), a = reg(), b = reg(); const i32 imm = one_in(3) ? (i32)rnd(16) * 8 - 64 : (i32)rnd(4096) - 2048;
  auto near = [&](i32 most) { i32 t = (i32)(rnd(end / 4) * 4) - (i32)at; if (one_in(8)) t += 2; return t > most ? most : t < -most ? -most : t; };
  switch (rnd(24)) {
    case 0: case 1: case 2: { static const u32 f[] = {0, 1, 2, 3, 4, 5, 6, 7, 0x100, 0x105, 8, 9, 10, 11, 12, 13, 14, 15}; const u32 x = f[rnd(18)]; return eR(0x33, x & 7, x >> 3, rd, a, b); }
    case 3: case 4: { static const u32 f[] = {0, 1, 5, 0x100, 0x105, 8, 12, 13, 14, 15}; const u32 x = f[rnd(10)]; return eR(0x3b, x & 7, x >> 3, rd, a, b); }
    case 5: case 6: case 7: { const u32 f = rnd(8); return eI(0x13, f, rd, a, f == 1 ? (i32)rnd(64) : f == 5 ? (i32)(rnd(64) | (one_in(2) ? 0x400 : 0)) : one_in(8) ? (i32)(1u << rnd(11)) - 1 : imm); }
    case 8: { const u32 f = rnd(3); return f == 0 ? eI(0x1b, 0, rd, a, imm) : eI(0x1b, f == 1 ? 1 : 5, rd, a, (i32)(rnd(32) | (f == 2 && one_in(2) ? 0x400 : 0))); }
    case 9: return (one_in(2) ? 0x37 : 0x17) | rd << 7 | (rnd(1 << 20) << 12);
    case 10: case 11: case 12: return eI(0x03, rnd(7), rd, one_in(6) ? a : 8 + rnd(6), imm);
    case 13: case 14: case 15: return eS(0x23, rnd(4), one_in(6) ? a : 8 + rnd(6), b, (u32)imm & 0xfff);
    case 16: { static const u32 f[] = {0, 1, 4, 5, 6, 7}; return eB(f[rnd(6)], a, one_in(3) ? 0 : b, near(4000)); }
    case 17: return one_in(3) ? eJ(one_in(2) ? 0 : 1, near(16000)) : eI(0x67, 0, one_in(2) ? 0 : 1, 14 + rnd(2), imm);
    case 18: { static const u32 f[] = {0, 1, 2, 3, 4, 8, 12, 16, 20, 24, 28}; const u32 x = f[rnd(11)]; return eR(0x2f, 2 + rnd(2), x << 2, rd, 8 + rnd(6), x == 2 ? 0 : b); }
    case 19: return one_in(2) ? eI(0x07, 2 + rnd(2), rd, 8 + rnd(6), imm) : eS(0x27, 2 + rnd(2), 8 + rnd(6), b, (u32)imm & 0xfff);
    case 20: { static const u32 f[] = {0x01, 0x00, 0x05, 0x04, 0x08, 0x09, 0x0c, 0x0d, 0x10, 0x11, 0x14, 0x15, 0x50, 0x51, 0x70, 0x71, 0x78, 0x79, 0x69, 0x61}; const u32 x = f[rnd(20)]; return eR(0x53, rnd(3), x, rd, a, x >= 0x60 && x < 0x78 ? (x & 0x10 ? 0 : rnd(4)) : x >= 0x78 ? 0 : b); }
    case 21: { static const u32 f[] = {0xC00, 0xC02, 0xC01, 0x001, 0x002, 0x003, 0x100, 0x140, 0x340, 0x300, 0x344, 0x144, 0x104, 0xB00}; const u32 n = f[rnd(14)]; if (n == 0x100 || n == 0x300) return one_in(2) ? eI(0x73, 6 + rnd(2), rd, one_in(2) ? 2 : 8, (i32)n) : eI(0x73, 2 + rnd(2), rd, 20 + rnd(3), (i32)n);  // SIE or MIE, or bits from x20 to x22
      return eI(0x73, 1 + rnd(3), rd, n == 0x340 || n == 0x140 ? 0 : a, (i32)n); }
    case 22: { static const u32 f[] = {0x0000100f, 0x0000000f, 0x00000073, 0x00100073, 0x12000073, 0x0045200f, 0x10500073}; return f[rnd(6 + one_in(40))]; }
    default: if (one_in(12)) return rnd(~0u) | 3; { u32 c; do c = rnd(65536); while ((c & 3) == 3 || !rvc(c) || (c & 0xe003) == 0x8002 || ((c & 0xe003) == 0xa001 && !one_in(4))); return c; }
  }
}
/// The trap handler skips the instruction. A timer interrupt sets the next one.
static void handler(bool s) {
  const i32 scratch = s ? 0x140 : 0x340, epc = s ? 0x141 : 0x341, cause = s ? 0x142 : 0x342; u32 at = HAND; auto w = [&](u32 i) { put32(at, i); at += 4; };
  w(eI(0x73, 1, 31, 31, scratch)); w(eS(0x23, 3, 31, 30, 0)); w(eI(0x73, 2, 30, 0, cause)); w(eB(4, 30, 0, 24));
  w(eI(0x73, 2, 30, 0, epc)); w(eI(0x13, 0, 30, 30, 4)); w(eI(0x73, 1, 0, 30, epc)); w(eI(0x03, 3, 30, 31, 0)); w(eJ(0, 8 + (s ? 12 : 28))); w(0);
  // interrupt
  at = HAND + 12 + 24; if (s) { w(0xC0102F73 /* csrr x30, time */); w(eI(0x13, 0, 30, 30, 40)); w(eI(0x73, 1, 0, 30, 0x14D)); w(eI(0x03, 3, 30, 31, 0)); }
  else { w(0x02004F37 /* lui x30, 0x2004 */); w(eS(0x23, 3, 31, 29, 8)); w(eI(0x03, 3, 29, 30, 0)); w(eI(0x13, 0, 29, 29, 40)); w(eS(0x23, 3, 30, 29, 0)); w(eI(0x03, 3, 29, 31, 8)); w(eI(0x03, 3, 30, 31, 0)); }
  put32(HAND + 32, eJ(0, (i32)(at - (HAND + 32)))); w(eI(0x73, 1, 31, 31, scratch)); w(s ? 0x10200073 : 0x30200073);
}
static void program(u32 mode) {
  const bool paged = mode != M_BARE, s = mode == S_PAGED || mode == U_PAGED; const u64 base = s ? VA : RAM_BASE;
  const u32 len = (20 + rnd(300)) * 4, start = CODE + (one_in(2) ? 0 : 4096 - rnd(40) * 4); handler(s);
  for (u32 at = 0; at < len;) { const u32 i = insn(at, len); if ((i & 3) == 3 && at + 4 <= len) { put32(start + at, i); at += 4; } else { const u16 h = (i & 3) == 3 ? 1 : (u16)i; mcpy(ram + start + at, &h, 2); at += 2; } }
  put32(start + len, eJ(0, -(i32)len)); for (u32 i = 0; i < DATA_PAGES * 512; i++) put64(DATA + i * 8, one_in(4) ? (u64)rnd(~0u) << 32 | rnd(~0u) : i);
  auto spot = [&]() -> u64 {
    switch (rnd(12)) {
      case 0: return base + DATA + 4096 * (1 + rnd(DATA_PAGES)) - rnd(16);                      // near the end of a page
      case 1: return base + (s ? 0x300000 : ram_size) - rnd(4096);                                // near the end of what is mapped, or of RAM
      case 2: return ~0ull - rnd(4096); case 3: return (1ull << 63) + rnd(64); case 4: return rnd(8192); // the address wraps, bit 63, the first page
      case 5: return base + start + rnd(len); case 6: return s ? base + 0x100000 + rnd(65536) : one_in(2) ? CLINT_BASE + 0xbff8 : PLIC_BASE + rnd(64) * 4;
      default: return base + DATA + rnd(DATA_PAGES * 512 - 256) * 8; } };
  for (u32 i = 1; i < 32; i++) { S.x[i] = i >= 8 && i < 14 ? spot() : i == 14 || i == 15 ? base + start + rnd(len / 4) * 4 : one_in(3) ? (u64)rnd(64) : one_in(2) ? (u64)(i64)(i32)rnd(~0u) : (u64)rnd(~0u) << 32 | rnd(~0u); S.f[i] = one_in(2) ? 0xffffffff00000000ull | rnd(~0u) : (u64)rnd(~0u) << 32 | rnd(~0u); }
  { static const u64 st[] = {MS_FS, 1u << 13, MS_SUM, MS_MXR, MS_MPRV, MS_MPP, 1u << 11, MS_SUM | MS_MXR | MS_FS}; for (u32 i = 20; i < 23; i++) S.x[i] = st[rnd(8)]; }
  S.f[0] = 0x3ff0000000000000ull; S.pc = base + start; S.mstatus = one_in(4) ? 0 : 1ull << 13; S.mtvec = RAM_BASE + HAND; S.stvec = VA + HAND; S.mscratch = RAM_BASE + SAVE; S.sscratch = VA + SAVE;
  if (paged) {
    const u64 up = mode == U_PAGED ? 16 : 0, bases[] = {VA, RAM_BASE}; for (u64 v : bases) put64(ROOT + (u32)(v >> 30) * 8, (RAM_BASE + ROOT + 0x1000 + (v == VA ? 0 : 0x1000)) >> 12 << 10 | 1);
    put64(ROOT + 0x1000, (RAM_BASE + ROOT + 0x3000) >> 12 << 10 | 1); put64(ROOT + 0x1008, RAM_BASE >> 12 << 10 | (one_in(2) ? 0xcf : 0x0f) | up); put64(ROOT + 0x2000, (RAM_BASE + ROOT + 0x3000) >> 12 << 10 | 1);
    for (u32 p = 0; p < 512; p++) { u32 to = p; u64 fl = one_in(2) ? 0xcf : 0x0f; if (p * 4096 >= DATA && p * 4096 < ROOT) { if (one_in(8)) fl = one_in(2) ? 0 : 0x43; if (one_in(4)) to = DATA / 4096 + rnd(DATA_PAGES); } const bool sys = p * 4096 == HAND || p * 4096 == SAVE; put64(ROOT + 0x3000 + p * 8, (RAM_BASE + to * 4096ull) >> 12 << 10 | (fl ? fl | (sys ? 0 : up) : 0)); }
    S.satp = 8ull << 60 | (RAM_BASE + ROOT) >> 12;
  }
  S.medeleg = s ? MEDELEG_OK : 0; S.mideleg = s ? MIDELEG_OK : 0; S.menvcfg = 1ull << 63 | 0xf0; S.senvcfg = 0xf0; S.mcounteren = S.scounteren = 7;
  S.priv = mode == S_PAGED ? 1 : mode == U_PAGED ? 0 : 3; if (mode == MPRV) S.mstatus |= MS_MPRV | 1ull << 11;
  if (one_in(2)) { if (s) { S.mie = IP_STI; S.stimecmp = rnd(100); if (one_in(2)) S.mstatus |= MS_SIE; } else { S.mie = IP_MTI; S.mtimecmp = rnd(100); S.mstatus |= MS_MIE; } }
  set_fs(); for (u32 p = 0; p < 0x30; p++) touch_page(p); set_satp(S.satp); update_mode();
}
static u64 case_seed(u64 s, u64 n) { return (s * 0x9E3779B97F4A7C15ull + n * 0xD1B54A32D192ED03ull) | 1; }
static u32 slice_budget(u64 more, u32 k) { seed = more + k * 77; return one_in(3) ? 1 + rnd(50) : 500 + rnd(3000); }

#ifdef __wasm__
// The test core uses the native generator and slice schedule, including when to clear the snapshot map.
extern "C" void SC_EXPORT(sc_random)(u64 s, u32 n) {
  seed = case_seed(s, n);
  mset(ram, 0, ram_size);
  program(rnd(MODES));
  const u64 more = seed;
  for (u32 k = 0; k < 6; k++) {
    const u32 budget = slice_budget(more, k);
    const u32 schedule = (budget << 1) | one_in(4);
    mcpy(scratch + k * 4, &schedule, 4);
  }
}
#else
struct Shot { State s; int rc; std::vector<u8> ram, flags; std::vector<u32> pages; };
static u64 insns, compiled_n, entered, traps, slept;
/// Compare every page against zero before omitting it. The core's dirty flags are a separate observation.
static void capture(Shot &x, int rc) {
  static const u8 zero[PAGE] = {};
  x.s = S; x.rc = rc; x.flags.assign(pflags, pflags + ram_pages); x.ram.clear(); x.pages.clear();
  for (u32 p = 0; p < ram_pages; p++) {
    const u8 *at = ram + p * PAGE;
    if (memcmp(at, zero, PAGE)) { x.pages.push_back(p); x.ram.insert(x.ram.end(), at, at + PAGE); }
  }
}
static void run(u64 sd, bool compiled, std::vector<Shot> &shots) {
  seed = sd; if (sc_jit(compiled ? 2 : 0)) { fprintf(stderr, "no memory for code\n"); exit(2); }
  if (sc_init(16, 0, 0, SC_FLAG_BARE | SC_FLAG_VIRTUAL_CLOCK)) exit(2);
  mset(ram, 0, ram_size);
  const u32 mode = rnd(MODES); program(mode); const u64 more = seed; const u64 c0 = jit.n_code, e0 = jit.n_enter;
  for (u32 k = 0; k < 6; k++) {
    const u32 n = slice_budget(more, k);
    slept += S.wfi; capture(shots[k], sc_run(n, 0));
    if (one_in(4)) sc_dirty_clear();
  }
  if (compiled) { insns += S.insns; compiled_n += jit.n_code - c0; entered += jit.n_enter - e0; traps += E.n_trap; }
}
int main(int c, char **v) {
  const double secs = c > 1 ? atof(v[1]) : 10; const u64 s0 = c > 2 ? strtoull(v[2], nullptr, 0) : 1; const long only = c > 3 ? atol(v[3]) : -1; timespec a, b; clock_gettime(CLOCK_MONOTONIC, &a);
  static std::vector<Shot> x(6), y(6); long compared = 0;
  for (long n = only < 0 ? 0 : only;; n++) {
    clock_gettime(CLOCK_MONOTONIC, &b); if ((double)(b.tv_sec - a.tv_sec) + (double)(b.tv_nsec - a.tv_nsec) / 1e9 > secs) break;
    const u64 sd = case_seed(s0, n); run(sd, false, x); run(sd, true, y);
    for (u32 k = 0; k < 6; k++) if (memcmp(&x[k].s, &y[k].s, sizeof(State)) || x[k].rc != y[k].rc || x[k].pages != y[k].pages || x[k].flags != y[k].flags || x[k].ram != y[k].ram) {
      const State &p = x[k].s, &q = y[k].s; printf("DIFFERENT seed %llu case %ld slice %u\n", (unsigned long long)s0, n, k);
      printf("  pc %llx %llx  insns %llu %llu  priv %u %u  mcause %llx %llx scause %llx %llx mepc %llx %llx sepc %llx %llx mtval %llx %llx\n", p.pc, q.pc, p.insns, q.insns, p.priv, q.priv, p.mcause, q.mcause, p.scause, q.scause, p.mepc, q.mepc, p.sepc, q.sepc, p.mtval, q.mtval);
      for (u32 i = 0; i < 32; i++) { if (p.x[i] != q.x[i]) printf("  x%u %llx %llx\n", i, p.x[i], q.x[i]); if (p.f[i] != q.f[i]) printf("  f%u %llx %llx\n", i, p.f[i], q.f[i]); }
      for (size_t i = 0; i < sizeof(State); i++) if (((u8 *)&p)[i] != ((u8 *)&q)[i]) { printf("  first byte of the state that differs: %zu\n", i); break; }
      if (x[k].rc != y[k].rc) printf("  sc_run said %d and %d\n", x[k].rc, y[k].rc); for (u32 p = 0; p < ram_pages; p++) if (x[k].flags[p] != y[k].flags[p]) { printf("  flags of page %u: %u %u\n", p, x[k].flags[p], y[k].flags[p]); break; }
      if (x[k].pages != y[k].pages) printf("  other pages changed\n"); else for (size_t i = 0; i < x[k].ram.size(); i++) if (x[k].ram[i] != y[k].ram[i]) { printf("  memory differs at page %u + %zu\n", x[k].pages[i / PAGE], i % PAGE); break; }
      return 1; }
    compared++;
    if (only >= 0) break;
  }
  printf("fuzz: %ld program%s, %llu instructions, %llu compiled blocks, entered %llu times, %llu traps, %llu slices began asleep, seed %llu, no difference\n", compared, compared == 1 ? "" : "s", insns, compiled_n, entered, traps, slept, (unsigned long long)s0); return 0;
}
#endif
