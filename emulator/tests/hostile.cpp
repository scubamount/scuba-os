// A guest that attacks the host, and snapshots with damaged fields. Built with ASan and UBSan, and with guard pages around guest RAM.
// Guest programs run in machine mode without translation (SC_FLAG_BARE), so they can drive every device register.
#include <csignal>
#include <cstdio>
#include <cstring>
#include <initializer_list>
#include <sys/mman.h>
#include <unistd.h>
static void *guarded(size_t n) { const size_t g = 16 << 20; char *p = (char *)mmap(nullptr, n + 2 * g, PROT_NONE, MAP_PRIVATE | MAP_ANON, -1, 0); mprotect(p + g, n, PROT_READ | PROT_WRITE); return p + g; }
#define mmap(a, n, ...) guarded(n)
#include "../src/core.cpp"

static u64 con_bytes, con_calls, net_calls, blk_calls, outside; static int blk_rc; static u32 blk_tag; static int bad;
extern "C" {
void host_console_out(uint32_t, const uint8_t *, uint32_t n) { con_calls++; con_bytes += n; }
void host_net_tx(const uint8_t *, uint32_t) { net_calls++; }
int32_t host_blk(uint32_t dev, uint32_t, uint32_t sector, const sc_seg *s, uint32_t n, uint32_t tag) {
  u64 total = 0; blk_calls++; blk_tag = tag; for (u32 i = 0; i < n; i++) { total += s[i].len; if ((u64)s[i].ptr + s[i].len > ram_size) outside++; }
  if (sector + total / 512 > S.disk_sectors[dev]) outside++; return blk_rc; }
}
static void check(bool ok, const char *what) { printf("%s %s\n", ok ? "ok  " : "FAIL", what); bad += !ok; fflush(stdout); }
template <class T> static void put(u64 pa, T v) { mcpy(ram + (pa - RAM_BASE), &v, sizeof v); }
template <class T> static T get(u64 pa) { T v; mcpy(&v, ram + (pa - RAM_BASE), sizeof v); return v; }
static void init(u32 mib = 32, u32 w = 0, u32 h = 0) { sc_init(mib, w, h, SC_FLAG_BARE); con_bytes = con_calls = net_calls = blk_calls = outside = 0; blk_rc = 0; sc_set_disk(1, 1 << 20, 0); }
static void exec_at(u64 pa, std::initializer_list<u32> code) { u64 a = pa; for (u32 i : code) { put(a, i); a += 4; } sc_touch((u32)((pa - RAM_BASE) / PAGE)); S.pc = pa; S.wfi = 0; S.priv = 3; }
constexpr u64 DESC = RAM_BASE + 0x100000, AVAIL = DESC + 0x4000, USED = DESC + 0x6000, BUF = DESC + 0x8000;
constexpr u32 WFI = 0x10500073, CONSOLE = 0, VDB = 2, NET = 5;
static u32 n_mmio;
static void mmio(u32 d, u32 reg, u32 v) { const u64 t = RAM_BASE + 0x10000 + 16 * n_mmio++; put<u64>(t, VIRTIO_BASE + 0x1000 * d + reg); put<u64>(t + 8, v); }
/** The guest writes the listed registers and sleeps. */
static int go(double insns = 100000) { put<u64>(RAM_BASE + 0x10000 + 16 * n_mmio, 0); n_mmio = 0; exec_at(RAM_BASE, {0x00010297, 0x0002b303, 0x0082b383, 0x00030863, 0x00732023, 0x01028293, 0xfedff06f, WFI, 0xffdff06f}); return sc_run(insns, 0); }
static void queue(u32 d, u32 q, u32 num, u64 desc, u64 avail, u64 used) { mmio(d, 0x70, 4); mmio(d, 0x30, q); mmio(d, 0x38, num); mmio(d, 0x80, (u32)desc); mmio(d, 0x90, (u32)avail); mmio(d, 0xa0, (u32)used); mmio(d, 0x44, 1); }
static void desc(u32 i, u64 pa, u32 len, u16 flags, u16 next) { const u64 e = DESC + 16 * i; put(e, pa); put(e + 8, len); put(e + 12, flags); put(e + 14, next); }
static void offer(u16 n) { for (u32 i = 0; i < 256; i++) put<u16>(AVAIL + 4 + 2 * i, 0); put<u16>(AVAIL + 2, n); }
static void disk_request(u32 type, u64 sector) { put(BUF, type); put(BUF + 8, sector); put<u8>(BUF + 64, 0xee); }

static void devices() {
  init(); disk_request(1, 0); desc(0, BUF, 8, 1, 1); desc(1, BUF + 8, 8 + 512, 1, 2); desc(2, BUF + 64, 1, 2, 0); offer(1); queue(VDB, 0, 8, DESC, AVAIL, USED); mmio(VDB, 0x50, 0); go();
  check(blk_calls == 1 && !outside && get<u8>(BUF + 64) == 0, "a disk write with a split header works");
  init(); disk_request(1, 0 - 0x800000ull); desc(0, BUF, 8, 1, 1); desc(1, BUF + 8, 8, 1, 2); desc(2, BUF + 64, 1, 2, 0); offer(1); queue(VDB, 0, 8, DESC, AVAIL, USED); mmio(VDB, 0x50, 0); go();
  check(!blk_calls && get<u8>(BUF + 64) == 1, "a split header cannot make a segment outside RAM");
  for (u32 type : {0u, 1u}) { init(); disk_request(type, ~0ull); desc(0, BUF, 16, 1, 1); desc(1, BUF + 512, 512, type ? 1 : 3, 2); desc(2, BUF + 64, 1, 2, 0); offer(1); queue(VDB, 0, 8, DESC, AVAIL, USED); mmio(VDB, 0x50, 0); go();
    check(!blk_calls && get<u8>(BUF + 64) == 1, type ? "a write past the end of the disk fails" : "a read past the end of the disk fails"); }
  init(); desc(0, BUF, 1, 0, 0); offer(1); queue(CONSOLE, 1, 8, DESC, AVAIL, AVAIL); mmio(CONSOLE, 0x50, 1); go(1000);
  check(con_calls <= 64, "a used ring on top of the avail ring does not loop for ever");
  init(128); for (u32 i = 0; i < 130; i++) desc(i, RAM_BASE, 128u << 20, i < 129, (u16)(i + 1)); offer(256); queue(CONSOLE, 1, 256, DESC, AVAIL, USED); mmio(CONSOLE, 0x50, 1); go(1000);
  check(con_bytes <= 2 << 20, "one notify cannot send terabytes to the host");
  init(); desc(0, BUF, 4096, 0, 0); offer(256); queue(CONSOLE, 1, 256, DESC, AVAIL, USED); mmio(CONSOLE, 0x50, 1); go(); check(con_bytes == 256 * 4096, "normal console output arrives");
  init(); desc(0, BUF, 65536, 0, 0); offer(256); queue(CONSOLE, 1, 256, DESC, AVAIL, USED); mmio(CONSOLE, 0x50, 1); int runs = 1; u64 most = 0, last = 0; go(); for (most = last = con_bytes; con_bytes < 256 * 65536 && runs < 100; runs++) { sc_run(1000, 0); if (con_bytes - last > most) most = con_bytes - last; last = con_bytes; }
  check(con_bytes == 256 * 65536 && most <= 2 << 20 && runs > 8, "a lot of output arrives in parts, without a second notify");
  init(); desc(0, BUF, 72, 0, 0); offer(1); queue(NET, 1, 8, DESC, AVAIL, USED); mmio(NET, 0x50, 1); go(); check(!net_calls && !S.vd[NET].status, "without the network flag there is no network device");
  init(); S.hle = 1; S.x[17] = 0x4442434E; S.x[10] = 65536; S.x[11] = RAM_BASE; exec_at(RAM_BASE, {0x05500893 /* li a7 */, WFI}); con_bytes = 0; S.priv = 1; for (int i = 0; i < 40; i++) { S.x[17] = 0x4442434E; S.x[16] = 0; S.x[10] = 65536; S.x[11] = RAM_BASE; sbi_call(); } check(io_full() && E.kick, "console output through SBI ends the run");
  init(); blk_rc = 1; disk_request(0, 0); desc(0, BUF, 16, 1, 1); desc(1, BUF + 512, 512, 3, 2); desc(2, BUF + 64, 1, 2, 0); offer(1); queue(VDB, 0, 8, DESC, AVAIL, USED); mmio(VDB, 0x50, 0); go(); check(sc_blk_inflight() == 1, "a slow disk request waits");
  mmio(VDB, 0x70, 0); go(); offer(0); queue(VDB, 0, 8, DESC, AVAIL, USED); go(); put<u8>(BUF + 64, 0xee); sc_blk_done(blk_tag, 1); check(get<u16>(USED + 2) == 0 && get<u8>(BUF + 64) == 0xee && !sc_blk_inflight(), "a request from before a reset does not reach the new queue");
  check(sc_init(16, 4096, 4096, 0) == -1, "a screen larger than half of memory is refused");
}

static void translation() {
  const u64 root = RAM_BASE + 0x20000, l1 = root + 0x1000, l0 = root + 0x2000, P1 = 0x80400000, P2 = 0x80600000; auto leaf = [](u64 pa) { return pa >> 12 << 10 | 0xcf; };
  auto setup = [&](u64 pte) { init(); put<u64>(root + 8, l1 >> 12 << 10 | 1); put<u64>(l1, pte); S.x[10] = 8ull << 60 | root >> 12; };
  setup(leaf(P1)); put<u64>(P1 + 0x1000, 0x1111); put<u64>(P2 + 0x1000, 0x2222); S.x[11] = 0x40001000; S.x[12] = 0x40000000; S.x[13] = l1; S.x[14] = leaf(P2); S.x[15] = MS_MPRV | 1u << 11;
  exec_at(RAM_BASE, {0x18051073 /* csrw satp */, 0x3007a073 /* loads use satp */, 0x0005ba03 /* ld s4, (a1) */, 0x3007b073, 0x00e6b023 /* sd a4, (a3) */, 0x3007a073, 0x12060073 /* sfence.vma a2 */, 0x0005ba83 /* ld s5, (a1) */, WFI}); sc_run(100, 0);
  check(S.x[20] == 0x1111 && S.x[21] == 0x2222, "a fence for one address flushes the whole large page");
  // P1 and P2 hold `j +8; wfi; li a0, N; wfi`. The page is mapped to P2 while the CPU can still use P1. After the fence, a branch in P2 must stay in P2.
  setup(l0 >> 12 << 10 | 1); for (u64 p : {P1, P2}) { put<u32>(p, 0x0080006f); put<u32>(p + 4, WFI); put<u32>(p + 8, p == P1 ? 0x00100513 : 0x00200513); put<u32>(p + 12, WFI); sc_touch((u32)((p - RAM_BASE) / PAGE)); }
  put<u64>(l0, leaf(P1)); put<u64>(l0 + 8, leaf(P2)); set_satp(S.x[10]); auto run = [&](u64 pc) { S.priv = 1; S.wfi = 0; S.mie = 0; S.pc = pc; update_mode(); S.x[10] = 0; sc_run(3, 0); return S.x[10]; };
  check(run(0x40000000) == 1 && run(0x40001000) == 2, "two pages with different code"); put<u64>(l0, leaf(P2)); put<u64>(l0 + 8, leaf(P1));
  jc_clear(spaces[slot_cur]); find_block(0x40000008); put<u64>(l0, leaf(P1)); run(0x40000000); put<u64>(l0, leaf(P2)); sfence(false, 0, false, 0); check(run(0x40000000) == 2 && run(0x40001000) == 1, "a branch link never leaves its physical page");
}

static void snapshots() {
  static State good, s; auto load = [&](auto f) { init(32, 640, 480); good = S; s = good; f(s); mcpy(&S, &s, sizeof s); const int r = sc_state_loaded(); sc_fb_collect(); return r; };
  check(load([](State &) {}) == 0, "an unchanged snapshot loads");
#define REFUSED(x) check(load([](State &s) { x; }) == -1, "refused: " #x)
  REFUSED(s.fb_w = s.fb_h = 65535); REFUSED(s.fb_off = 0xfffff000); REFUSED(s.ctrl_n = 100000); REFUSED(s.vd[0].q[1].num = 0x10000000); REFUSED(s.vd[0].q[1].num = 3); REFUSED(s.ipt = 0); REFUSED(s.priv = 2); REFUSED(s.disk_sectors[1] = ~0ull);
  REFUSED(s.rx[1].w = s.rx[1].r + 70000); REFUSED(s.inw[0] = s.inr[0] + INQ + 1); REFUSED(s.layout ^= 1); REFUSED(s.flags |= SC_FLAG_VIRTUAL_CLOCK); REFUSED(s.mstatus |= 2 << 11);
  check(load([](State &s) { s.pc = RAM_BASE + 0xfff; s.mepc = s.sepc = 1; s.vd[3].id = 77; s.vd[3].slot = 4000; s.blk_inflight = 9; }) == 0 && !(S.pc & 1) && !S.mepc && !S.sepc && S.vd[3].slot == 3 && !S.blk_inflight, "odd addresses and wrong device names are corrected"); sc_run(1000, 0);
}
int main() { signal(SIGALRM, [](int) { static const char m[] = "FAIL a run did not return\n"; (void)!write(1, m, sizeof m - 1); _exit(1); }); alarm(50); devices(); translation(); snapshots(); printf("%s\n", bad ? "hostile guest: FAILED" : "hostile guest: passed"); return bad != 0; }
