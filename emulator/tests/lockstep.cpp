// Boots the real guest on a virtual clock, runs one command through the guest agent, and prints what an equal core must also print.
// The clock counts instructions, so two correct cores give the same line for the same command.
// Usage: lockstep <Image> <initrd> <shell|desktop> <command> [every] [root image] [data image]     every: state hash after each N slices
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <unordered_map>
#include <vector>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#include "../include/scuba.h"
using u8 = uint8_t; using u32 = uint32_t; using u64 = uint64_t;
static double now() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }
struct File { const u8 *p = nullptr; size_t n = 0; };
static File map(const char *path) { int f = open(path, O_RDONLY); struct stat s; if (f < 0 || fstat(f, &s)) { perror(path); exit(2); } void *p = mmap(nullptr, (size_t)s.st_size, PROT_READ, MAP_PRIVATE, f, 0); close(f); return {(const u8 *)p, (size_t)s.st_size}; }
static std::string agent, serial; static File disk[2]; static std::unordered_map<u32, std::vector<u8>> over[2];
extern "C" {
static u64 mix(u64 h, const u8 *p, size_t n);
static u64 seen = 1;  // everything that left the machine: order, channel, length and bytes
static void see(u64 what, const u8 *p, u32 n) { seen = mix(mix(seen, (const u8 *)&what, 8) + n, p, n); }
void host_console_out(uint32_t port, const uint8_t *p, uint32_t n) { see(port, p, n); (port == 1 ? agent : serial).append((const char *)p, n); }
void host_net_tx(const uint8_t *p, uint32_t n) { see(9, p, n); }
int32_t host_blk(uint32_t dev, uint32_t type, uint32_t sector, const sc_seg *s, uint32_t n, uint32_t) {
  see(16 + dev * 8 + type, (const u8 *)&sector, 4); if (type == 1) for (u32 i = 0; i < n; i++) see(100, sc_ram() + s[i].ptr, s[i].len);
  u64 off = (u64)sector * 512; if (type == 4) return 0;
  for (u32 i = 0; i < n; i++) for (u32 k = 0; k < s[i].len;) {
    const u32 b = (u32)(off / 4096), o = (u32)(off % 4096); u32 m = 4096 - o; if (m > s[i].len - k) m = s[i].len - k; u8 *g = sc_ram() + s[i].ptr + k; auto it = over[dev].find(b);
    if (type == 0) { if (it != over[dev].end()) memcpy(g, &it->second[o], m); else if (off + m <= disk[dev].n) memcpy(g, disk[dev].p + off, m); else memset(g, 0, m); }
    else { if (it == over[dev].end()) it = over[dev].emplace(b, std::vector<u8>(disk[dev].p + (u64)b * 4096, disk[dev].p + (u64)b * 4096 + 4096)).first; memcpy(&it->second[o], g, m); }
    k += m; off += m; }
  return 0; }
}
static u64 mix(u64 h, const u8 *p, size_t n) { for (; n >= 8; n -= 8, p += 8) { u64 v; memcpy(&v, p, 8); h = (h ^ v) * 0x9E3779B97F4A7C15ull; h ^= h >> 32; } for (; n; n--) h = (h ^ *p++) * 0x100000001b3ull; return h; }
static u32 ram_bytes;
/// The two dirty maps are observable. CODE and WMAP are internal hints that change when the decode arena fills.
static u64 hash_all(int r) {
  u64 h = mix(mix(seen + (u64)r, sc_state(), sc_state_size()), sc_ram(), ram_bytes);
  const u8 *flags = sc_page_flags();
  for (u32 p = 0; p < ram_bytes / 4096; p++) h = (h ^ (flags[p] & (SC_PAGE_DIRTY_SNAP | SC_PAGE_DIRTY_FB))) * 0x100000001b3ull;
  return h;
}
static void frame(std::string &out, u8 kind, u32 id, const std::string &b) { u32 n = (u32)b.size(); out.append((char *)&n, 4); out += (char)kind; out.append((char *)&id, 4); out += b; }
int main(int c, char **v) {
  if (c < 5 || (!strcmp(v[3], "desktop") && c < 8)) { fprintf(stderr, "usage: lockstep <Image> <initrd> <shell|desktop> <command> [every]\n       lockstep <Image> <initrd> desktop <command> <every, or 0> <root image> <data image>\n"); return 2; }
  const bool desk = !strcmp(v[3], "desktop"); const long every = c > 5 ? atol(v[5]) : 0; File k = map(v[1]), i = map(v[2]); const u32 mib = 128; ram_bytes = mib << 20;
#ifdef SC_JIT
  if (int e = sc_jit(getenv("SCUBA_JIT") ? (u32)atoi(getenv("SCUBA_JIT")) : 24)) { fprintf(stderr, "no compiler (%d)\n", e); return 2; }
#endif
  if (sc_init(mib, 1024, 768, SC_FLAG_VIRTUAL_CLOCK)) return 2;
  if (desk) for (u32 d = 0; d < 2; d++) { disk[d] = map(v[6 + d]); sc_set_disk(d, (double)disk[d].n, d == 0); }
  memcpy(sc_ram() + 0x200000, k.p, k.n); memcpy(sc_initrd_ptr((u32)i.n), i.p, i.n); sc_set_epoch_us(1.7e15);
  std::string cmd = std::string("quiet console=hvc0 panic=-1 scuba.mode=") + v[3]; memcpy(sc_scratch(), cmd.data(), cmd.size()); memset(sc_scratch() + cmd.size(), 0x5a, 64); if (sc_boot((u32)i.n, (u32)cmd.size(), 64)) return 2;
  std::string out, text; bool sent = false, done = false; int code = -1; double t0 = now(), ran = 0, boot = 0; double i0 = 0; long n = 0; int idle = 0; const long most = getenv("SLICES") ? atol(getenv("SLICES")) : 100000;
  while (!done) {
    if (n >= most) { fprintf(stderr, "no end after %ld slices: pc %08x, %.0f instructions\n%s\n", n, (u32)sc_counter(6), sc_counter(0), serial.c_str()); return 1; }
    if (!out.empty()) { const u32 m = out.size() < 32768 ? (u32)out.size() : 32768; memcpy(sc_scratch(), out.data(), m); out.erase(0, sc_console_in(1, m)); }
    const double a = now(); const int r = sc_run(1e6, 0); ran += now() - a; n++;
    const bool sample = every && n % every == 0;
    const u64 hash = sample ? hash_all(r) : 0;
    const u32 changed = sc_fb_collect();
    see(101, (const u8 *)&r, sizeof r); see(102, (const u8 *)&changed, sizeof changed);
    if (sample) printf("slice %ld insns %.0f pc %08x hash %016llx screen %u\n", n, sc_counter(0), (u32)sc_counter(6), (unsigned long long)hash, changed);
    if (r > 1) { fprintf(stderr, "the machine stopped (%d): %s\n", r, serial.c_str()); return 1; }
    idle = r == 1 ? idle + 1 : 0; if (idle > 100000) { fprintf(stderr, "the guest sleeps for ever\n%s\n", serial.c_str()); return 1; }
    while (agent.size() >= 9) {
      u32 len, id; memcpy(&len, agent.data(), 4); memcpy(&id, agent.data() + 5, 4); const u8 kind = (u8)agent[4]; if (agent.size() < 9 + (size_t)len) break; std::string b = agent.substr(9, len); agent.erase(0, 9 + len);
      if (kind == 70 && !sent) { sent = true; boot = ran; i0 = sc_counter(0); std::string cmdline = desk ? "i=0; while [ ! -e /run/desktop-ready ]; do i=$((i+1)); [ $i -gt 3000 ] && exit 1; sleep 0.01; done; " : ""; cmdline = "cmd=" + cmdline + v[4]; cmdline += '\0'; frame(out, 1, 7, cmdline); frame(out, 3, 7, ""); }
      else if (kind == 64 || kind == 65) text += b; else if (kind == 66) { done = true; size_t p = b.find("code="); code = p == std::string::npos ? -2 : atoi(b.c_str() + p + 5); } }
  }
  const double all = sc_counter(0), w = ran - boot;
  printf("%s", text.c_str()); printf("exit %d boot_insns %.0f insns %.0f traps %.0f irqs %.0f slices %ld hash %016llx\n", code, i0, all - i0, sc_counter(4), sc_counter(5), n, (unsigned long long)hash_all(0));
  fprintf(stderr, "{\"boot_ms\":%.3f,\"boot_mips\":%.0f,\"work_ms\":%.3f,\"work_mips\":%.0f,\"wall_ms\":%.3f,\"blocks\":%.0f,\"flushes\":%.0f,\"compiled\":%.0f,\"entered\":%.0f,\"walks\":%.0f}\n", boot, i0 / boot / 1e3, w, (all - i0) / w / 1e3, now() - t0, sc_counter(2), sc_counter(3), sc_counter(8), sc_counter(9), sc_counter(7));
  return 0;
}
