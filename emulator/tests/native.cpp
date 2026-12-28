// Native host for the core: runs ISA test ELFs, or boots Linux on stdio.
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <time.h>
#include "../src/machine.h"
static std::vector<uint8_t> slurp(const char *p) { FILE *f = fopen(p, "rb"); if (!f) { perror(p); exit(2); } std::vector<uint8_t> v; uint8_t b[65536]; size_t n; while ((n = fread(b, 1, sizeof b, f))) v.insert(v.end(), b, b + n); fclose(f); return v; }
static double now() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e6 + t.tv_nsec / 1e3; }
static std::string out;
extern "C" {
void host_console_out(uint32_t port, const uint8_t *p, uint32_t n) { if (port != 1) { fwrite(p, 1, n, stdout); fflush(stdout); out.append((const char *)p, n); } }
int32_t host_blk(uint32_t, uint32_t, uint32_t, const sc_seg *, uint32_t, uint32_t) { return -1; }
void host_net_tx(const uint8_t *, uint32_t) {}
}
template <class T> static T rd(const std::vector<uint8_t> &v, size_t o) { T t; memcpy(&t, &v.at(o), sizeof t); return t; }
static int isa(const char *path) {
  auto e = slurp(path);
#if SC_JIT
  if (sc_jit(getenv("SCUBA_JIT") ? (uint32_t)atoi(getenv("SCUBA_JIT")) : 1)) return 2;
  const double entered = sc_counter(9);
#endif
  if (sc_init(32, 0, 0, SC_FLAG_BARE)) return 2;
  uint64_t phoff = rd<uint64_t>(e, 32), shoff = rd<uint64_t>(e, 40), tohost = 0; int phn = rd<uint16_t>(e, 56), shn = rd<uint16_t>(e, 60);
  for (int i = 0; i < phn; i++) { size_t p = phoff + 56 * i; if (rd<uint32_t>(e, p) != 1) continue; uint64_t off = rd<uint64_t>(e, p + 8), pa = rd<uint64_t>(e, p + 24), fs = rd<uint64_t>(e, p + 32); if (fs) memcpy(sc_ram() + (pa - 0x80000000), &e.at(off), fs); }
  for (int i = 0; i < shn; i++) { size_t s = shoff + 64 * i; if (rd<uint32_t>(e, s + 4) != 2) continue; uint64_t off = rd<uint64_t>(e, s + 24), sz = rd<uint64_t>(e, s + 32), str = rd<uint64_t>(e, shoff + 64 * rd<uint32_t>(e, s + 40) + 24);
    for (uint64_t k = 0; k < sz / 24; k++) if (!strcmp((const char *)&e.at(str + rd<uint32_t>(e, off + 24 * k)), "tohost")) tohost = rd<uint64_t>(e, off + 24 * k + 8); }
  ((State *)sc_state())->pc = rd<uint64_t>(e, 24);  // ELF entry
  if (!tohost) { printf("no tohost\n"); return 2; }
  if (getenv("TRACE")) { const State *s = (const State *)sc_state(); uint64_t traps = 0; for (long i = 0, k = 0; i < 3000000 && k < atoi(getenv("TRACE")); i++) { sc_run(1, i); if ((uint64_t)sc_counter(4) != traps) { traps = (uint64_t)sc_counter(4); k++; printf("trap %ld priv=%u pc=%llx scause=%llx sepc=%llx stval=%llx mcause=%llx mepc=%llx mtval=%llx\n", i, s->priv, (unsigned long long)s->pc, (unsigned long long)s->scause, (unsigned long long)s->sepc, (unsigned long long)s->stval, (unsigned long long)s->mcause, (unsigned long long)s->mepc, (unsigned long long)s->mtval); } } }
  for (int i = 0; i < 4000; i++) { sc_run(5000, i * 100.0); uint64_t t; memcpy(&t, sc_ram() + (tohost - 0x80000000), 8); if (t == 1) {
#if SC_JIT
    if ((!getenv("SCUBA_JIT") || atoi(getenv("SCUBA_JIT"))) && sc_counter(9) == entered) { printf("passed, but never in compiled code\n"); return 4; }
#endif
    return 0; } if (t) { printf("test %llu failed\n", (unsigned long long)(t >> 1)); return 1; } }
  printf("timeout pc=%08x\n", (unsigned)sc_counter(6)); return 3;
}
int main(int c, char **v) {
  if (c >= 3 && !strcmp(v[1], "isa")) { int bad = 0; for (int i = 2; i < c; i++) { fflush(stdout); int r = isa(v[i]); const char *n = strrchr(v[i], '/'); if (r) { printf("FAIL %s\n", n ? n + 1 : v[i]); bad++; } } printf("%d passed, %d failed\n", c - 2 - bad, bad); return bad != 0; }
  if (c >= 5 && !strcmp(v[1], "linux")) {  // linux <Image> <initrd|-> <seconds> [cmdline] [stop text]
    auto k = slurp(v[2]); std::vector<uint8_t> i; if (strcmp(v[3], "-")) i = slurp(v[3]); double lim = atof(v[4]) * 1e6; std::string cmd = c > 5 ? v[5] : "earlycon=sbi console=hvc0"; const char *stop = c > 6 ? v[6] : nullptr;
    if (sc_init(128, 1024, 768, 0)) return 2; memcpy(sc_ram() + 0x200000, k.data(), k.size()); if (i.size()) memcpy(sc_initrd_ptr(i.size()), i.data(), i.size());
    memcpy(sc_scratch(), cmd.data(), cmd.size()); memset(sc_scratch() + cmd.size(), 0x5a, 64); if (sc_boot(i.size(), cmd.size(), 64)) return 2;
    double t0 = now(), t = t0; int r = 0; while ((t = now()) - t0 < lim) { r = sc_run(500000, t - t0); if (r > 1) break; if (stop && out.find(stop) != std::string::npos) break; if (r == 1) { timespec d{0, 200000}; nanosleep(&d, nullptr); } }
    double s = (now() - t0) / 1e6; fprintf(stderr, "\n[rc=%d insns=%.1fM time=%.3fs mips=%.0f blocks=%.0f flushes=%.0f traps=%.0f irqs=%.0f walks=%.0f pc=%08x]\n", r, sc_counter(0) / 1e6, s, sc_counter(0) / 1e6 / s, sc_counter(2), sc_counter(3), sc_counter(4), sc_counter(5), sc_counter(7), (unsigned)sc_counter(6)); return 0;
  }
  fprintf(stderr, "usage: native isa <elf>... | linux <Image> <initrd|-> <seconds> [cmdline] [stop text]\n"); return 2;
}
