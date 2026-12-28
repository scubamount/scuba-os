// What compiled code must keep, one case each. Every case runs on the interpreter and on code that is compiled at the first visit.
// Guest RAM stands between guard pages.
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <initializer_list>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>
#include <vector>
static void *guarded(size_t n) { static char *all; const size_t g = 64 << 20; if (!all) { all = (char *)mmap(nullptr, n + 2 * g, PROT_NONE, MAP_PRIVATE | MAP_ANON, -1, 0); mprotect(all + g, n, PROT_READ | PROT_WRITE); } return all + g; }
#define RAM_PLACE(n) guarded(n)
#include "../src/core.cpp"
extern "C" { void host_console_out(uint32_t, const uint8_t *, uint32_t) {} void host_net_tx(const uint8_t *, uint32_t) {} int32_t host_blk(uint32_t, uint32_t, uint32_t, const sc_seg *, uint32_t, uint32_t) { return -1; } }
static int bad; static bool native_on; static double entered;
static void check(bool ok, const char *what) { printf("%s %-11s %s\n", ok ? "ok  " : "FAIL", native_on ? "compiled" : "interpreter", what); bad += !ok; fflush(stdout); }
constexpr u64 CODE = RAM_BASE + 0x1000, DATA = RAM_BASE + 0x10000, HAND = RAM_BASE + 0x8000; constexpr u32 WFI = 0x10500073, FENCE_I = 0x0000100f;
static void put(u64 pa, std::initializer_list<u32> c) { u64 a = pa; for (u32 i : c) { mcpy(ram + (a - RAM_BASE), &i, 4); a += 4; } for (u64 p = pa; p < a + PAGE; p += PAGE) sc_touch((u32)((p - RAM_BASE) / PAGE)); }
static void start(std::initializer_list<u32> code) { if (sc_jit(native_on ? 1 : 0) || sc_init(16, 0, 0, SC_FLAG_BARE | SC_FLAG_VIRTUAL_CLOCK)) exit(2); mset(ram, 0, 1 << 20); put(CODE, code); put(HAND, {WFI, eJ(0, -4)}); S.pc = CODE; S.mtvec = HAND; entered = sc_counter(9); }
static bool was_native() { return !native_on || sc_counter(9) > entered; }
static u32 addi(u32 d, u32 a, i32 i) { return eI(0x13, 0, d, a, i); }
static double ms() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (double)t.tv_sec * 1e3 + (double)t.tv_nsec / 1e6; }

static void loops() {
  start({eJ(0, 0)}); double t = ms(); int r = sc_run(1e6, 0); check(r == SC_RUN_BUDGET && S.insns >= 1000000 && S.insns < 1000100 && S.pc == CODE && was_native(), "a jump to itself gives the machine back after its instructions"); check(ms() - t < 1000, "and in time");
  start({addi(1, 1, 1), eB(0, 0, 0, -4)}); r = sc_run(1e6, 0); check(r == SC_RUN_BUDGET && S.x[1] == S.insns / 2, "a loop without a way out does the same");
  start({addi(1, 1, 1), eJ(0, -4)}); S.mie = IP_MTI; S.mstatus = MS_MIE; S.mtimecmp = 1000; sc_run(1e7, 0); check(S.mcause == (1ull << 63 | 7) && S.x[1] * 2 >= 1000 * VIRT_IPT - 2 && S.x[1] * 2 < 1000 * VIRT_IPT + 200 && was_native(), "a timer interrupt reaches a loop without a way out");
  start({addi(1, 1, 1), eI(0x73, 6, 0, 8, 0x300), eJ(0, -8)}); S.mie = IP_MSI; S.msip = 1; sc_run(1e6, 0); check(S.mcause == (1ull << 63 | 3) && S.x[1] == 1 && was_native(), "an interrupt that a status write allows comes before the next round");
}
static void wake() {
  start({addi(1, 0, 7), WFI, addi(2, 0, 9)});
  S.mie = IP_MTI; S.mstatus = MS_MIE; S.mtimecmp = 100;
  const int first = sc_run(2, 0);
  check(first == SC_RUN_BUDGET && S.wfi && S.pc == CODE + 8 && S.x[1] == 7 && was_native(), "wait for an interrupt at the end of a slice");
  const int second = sc_run(1001, 0);
  check(second == SC_RUN_BUDGET && S.mepc == CODE + 8 && S.mcause == (1ull << 63 | 7) && S.pc == HAND + 4 && !S.x[2], "the virtual timer wakes the machine at the saved pc");
}
static void crossing_store_fault() {
  start({addi(11, 0, 255), eS(0x23, 1, 10, 11, 0), addi(12, 0, 1), WFI});
  constexpr u64 root = DATA, mid = DATA + PAGE, last = DATA + 2 * PAGE, next = DATA + 3 * PAGE;
  auto map = [](u64 table, u32 slot, u64 page, u64 flags) {
    const u64 pte = (page >> 12 << 10) | flags;
    mcpy(ram + (table - RAM_BASE) + slot * 8, &pte, 8);
  };
  map(root, 0, mid, 1); map(mid, 0, last, 1); map(mid, 1, next, 1);
  // Byte one invalidates its own leaf. Byte two translates, but the physical address is outside RAM.
  map(last, 511, last, 0xc7); map(next, 0, RAM_BASE + ram_size, 0xc7);
  S.x[10] = 0x1fffff; S.mstatus = MS_MPRV | (1u << 11);
  set_satp((8ull << 60) | (root >> 12));
  sc_run(100, 0);
  check(ram[last - RAM_BASE + PAGE - 1] == 255 && S.mcause == EXC_STORE_ACCESS && S.mtval == 0x200000 &&
        S.mepc == CODE + 4 && !S.x[12] && was_native(), "a crossing store takes its original fault without repeating the first byte");
}
static void traps() {
  start({addi(1, 0, 5), addi(2, 1, 1), eI(0x03, 3, 3, 10, 0), addi(4, 0, 9)}); S.x[10] = DATA + (32ull << 20); sc_run(100, 0); check(S.mepc == CODE + 8 && S.mcause == EXC_LOAD_ACCESS && S.mtval == S.x[10] && S.x[2] == 6 && !S.x[4] && was_native(), "a load outside memory in the middle of a block: exact pc and address, nothing after it");
  start({addi(1, 0, 5), 0x00000013, eS(0x23, 3, 10, 1, 0), addi(4, 0, 9)}); S.x[10] = ~0ull - 3; sc_run(100, 0); check(S.mcause == EXC_STORE_ACCESS && S.mepc == CODE + 8 && !S.x[4] && was_native(), "a store whose address wraps around");
  start({eI(0x03, 3, 3, 10, 0)}); S.x[10] = RAM_BASE + ram_size - 4; mset(ram + ram_size - 8, 0x77, 8); sc_run(100, 0); check(S.mcause == EXC_LOAD_ACCESS && S.mepc == CODE && !S.x[3] && was_native(), "a load that begins in memory and ends outside");
  start({eI(0x03, 3, 4, 11, 0), eI(0x03, 3, 3, 10, 0)}); S.x[11] = RAM_BASE + ram_size - 8; S.x[10] = RAM_BASE + ram_size - 4; sc_run(100, 0); check(S.mcause == EXC_LOAD_ACCESS && S.mepc == CODE + 4 && !S.x[3] && was_native(), "the same when the table already has the last page");
  start({eI(0x03, 3, 4, 11, 0), eS(0x23, 3, 11, 0, 0), eS(0x23, 3, 10, 1, 0)}); S.x[11] = RAM_BASE + ram_size - 8; S.x[10] = RAM_BASE + ram_size - 1; sc_run(100, 0); check(S.mcause == EXC_STORE_ACCESS && S.mepc == CODE + 8 && was_native(), "and for a store");
  start({eR(0x2f, 3, 0, 3, 10, 1)}); S.x[10] = RAM_BASE + ram_size; sc_run(100, 0); check(S.mcause == EXC_STORE_ACCESS && S.mepc == CODE, "an atomic outside memory");
  start({eR(0x2f, 3, 0, 3, 10, 1)}); S.x[10] = DATA + 4; sc_run(100, 0); check(S.mcause == EXC_STORE_MIS && S.mepc == CODE, "an atomic that is not aligned");
  for (int k = 0; k < 2; k++) { start({k ? FENCE_I : 0x00000013, eI(0x03, 3, 3, 10, 0), eS(0x23, 3, 11, 3, 0), eI(0x03, 3, 4, 11, 0), WFI}); S.x[10] = DATA + PAGE - 3; S.x[11] = DATA + 3 * PAGE - 5; for (u32 i = 0; i < 8; i++) ram[DATA - RAM_BASE + PAGE - 3 + i] = (u8)(i + 1); flush_all_spaces(); sc_run(100, 0);
    check(S.x[3] == 0x0807060504030201ull && S.x[4] == S.x[3] && was_native(), "a load and a store across two pages, right after a flush"); }
  // The first page is not memory here. An empty table entry must not look like it, for any width at its end.
  for (u32 f = 1; f < 4; f++) { start({eI(0x03, f, 3, 10, 0)}); S.x[10] = 0x1000 - 1; sc_run(100, 0); check((S.mcause == EXC_LOAD_ACCESS || S.mcause == EXC_LOAD_MIS) && !S.x[3], "a crossing from the first page with an empty table"); }
}
static void outside() {
  start({eS(0x23, 2, 10, 11, 0), addi(1, 1, 1), eJ(0, -4)}); S.x[10] = 0x2000000; S.x[11] = 1; S.mie = IP_MSI; S.mstatus = MS_MIE; sc_run(1e6, 0); check(S.mcause == (1ull << 63 | 3) && S.x[1] < 3 && was_native(), "a store to a device is seen at once, not at the end of the slice");
  start({eS(0x23, 3, 10, 11, 0), WFI}); S.x[10] = DATA; sc_dirty_clear(); sc_run(100, 0); const u32 p = (u32)((DATA - RAM_BASE) / PAGE); check((pflags[p] & (SC_PAGE_DIRTY_SNAP | SC_PAGE_DIRTY_FB)) == (SC_PAGE_DIRTY_SNAP | SC_PAGE_DIRTY_FB) && !(pflags[p + 1] & SC_PAGE_DIRTY_SNAP) && was_native(), "a store marks its page for the snapshot and for the screen");
}
static void helpers() {
  start({eI(0x73, 1, 5, 5, 0x340), eI(0x73, 1, 5, 5, 0x340), eI(0x73, 1, 19, 19, 0x340), eI(0x73, 2, 18, 0, 0x340), eR(0x2f, 3, 0, 7, 10, 6), WFI}); S.x[5] = 0x55; S.x[19] = 0x99; S.x[6] = 3; S.x[7] = 1; S.x[10] = DATA; sc_run(100, 0); u64 m; mcpy(&m, ram + (DATA - RAM_BASE), 8);
  check(S.x[5] == 0x55 && S.x[18] == 0x99 && S.x[19] == 0 && S.x[7] == 0 && m == 3 && was_native(), "status and atomic instructions see and change every guest register");
}
static void changes() {
  const u32 one = addi(1, 0, 1), two = addi(1, 0, 2);
  start({one, eS(0x23, 2, 10, 11, 0), FENCE_I, addi(3, 3, 1), addi(4, 4, -1), eB(1, 4, 0, -20), WFI}); S.x[4] = 2; S.x[10] = CODE; S.x[11] = two; sc_run(100, 0); check(S.x[1] == 2 && S.x[3] == 2 && was_native(), "code that changes itself, with fence.i");
  start({eJ(1, 0x100), addi(5, 1, 0), eS(0x23, 2, 10, 11, 0), eJ(1, 0xf4), WFI}); put(CODE + 0x100, {addi(6, 6, 1), addi(7, 6, 0), eI(0x67, 0, 0, 1, 0)}); S.x[10] = CODE + 0x100; S.x[11] = addi(6, 6, 16); sc_run(1000, 0); check(S.x[6] == 17 && was_native(), "a store into a function that ran before changes it without fence.i");
  start({eJ(1, 0x100), addi(12, 0, 3), eB(1, 4, 12, 8), eS(0x23, 2, 10, 11, 0), addi(4, 4, -1), eB(1, 4, 0, -20), WFI}); put(CODE + 0x100, {addi(6, 6, 1), eI(0x67, 0, 0, 1, 0)}); S.x[4] = 5; S.x[10] = CODE + 0x100; S.x[11] = addi(6, 6, 16); sc_run(1000, 0); check(S.x[6] == 3 + 2 * 16 && was_native(), "a call that already jumps straight to the old code finds the new code");
  start({eJ(0, 0)}); put(CODE + PAGE, {one, eI(0x67, 0, 0, 9, 0)}); put(CODE, {eI(0x67, 0, 9, 8, 0), WFI}); S.x[8] = CODE + PAGE; sc_run(100, 0); const bool first = S.x[1] == 1; put(CODE + PAGE, {two}); S.pc = CODE; S.wfi = 0; sc_run(100, 0); check(first && S.x[1] == 2 && was_native(), "code that the host or a device changes");
}
static void snapshots() {
  start({addi(1, 1, 1), addi(5, 0, 7), eJ(0, -8)}); sc_run(3000, 0); const State s0 = S; std::vector<u8> m0(ram, ram + ram_size); sc_dirty_clear(); sc_run(3000, 0); const State s1 = S; check(was_native() && s1.x[1] > s0.x[1], "a machine runs on after a snapshot");
  put(CODE, {addi(1, 1, 5), addi(5, 0, 9)}); sc_run(3000, 0); check(S.x[5] == 9, "other code ran in between");
  for (u32 p = 0; p < ram_pages; p++) if (pflags[p] & SC_PAGE_DIRTY_SNAP) { sc_touch(p); mcpy(ram + p * PAGE, &m0[p * PAGE], PAGE); } S = s0; sc_state_loaded(); sc_dirty_clear(); sc_run(3000, 0); check(!memcmp(&S, &s1, sizeof S), "after a restore the old code runs again, to the same state");
  if (native_on) {
    const u64 before = jit.n_code;
    S = s0; sc_state_loaded(); sc_run(3000, 0);
    check(jit.n_code > before && !memcmp(&S, &s1, sizeof S), "a restore discards compiled blocks even when no pages changed");
  }
  start({eJ(0, 0)}); mcpy(ram, m0.data(), ram_size); S = s0; sc_state_loaded(); for (u32 p = 0; p < ram_pages; p++) sc_touch(p); sc_run(3000, 0); check(!memcmp(&S, &s1, sizeof S) && was_native(), "a copy in a new machine comes to the same state");
}
int main() {
  signal(SIGALRM, [](int) { static const char m[] = "FAIL a run did not return\n"; (void)!write(1, m, sizeof m - 1); _exit(1); }); alarm(50);
  for (native_on = false;; native_on = true) { loops(); wake(); traps(); crossing_store_fault(); outside(); helpers(); changes(); snapshots(); if (native_on) break; }
  sc_jit(0); native_on = false; start({addi(1, 0, 5), WFI}); entered = sc_counter(9); sc_run(100, 0); check(S.x[1] == 5 && sc_counter(9) == entered, "with the compiler off nothing runs compiled");
  printf("%s\n", bad ? "compiled code: FAILED" : "compiled code: passed"); return bad != 0;
}
