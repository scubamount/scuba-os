// Minimal flattened device tree writer.
struct Fdt {
  u8 *b; u32 n = 0, sn = 0; char s[1024];
  static u32 be(u32 v) { return __builtin_bswap32(v); }
  static u32 len(const char *p) { u32 i = 0; while (p[i]) i++; return i; }
  void w(u32 v) { v = be(v); mcpy(b + n, &v, 4); n += 4; }
  void raw(const void *p, u32 l) { mcpy(b + n, p, l); n += l; while (n & 3) b[n++] = 0; }
  void begin(const char *nm) { w(1); raw(nm, len(nm) + 1); }
  void end() { w(2); }
  u32 str(const char *k) {
    const u32 l = len(k) + 1;
    for (u32 i = 0; i + l <= sn; i++) if (!__builtin_memcmp(s + i, k, l)) return i;
    mcpy(s + sn, k, l); sn += l; return sn - l;
  }
  void prop(const char *k, const void *p, u32 l) { w(3); w(l); w(str(k)); raw(p, l); }
  void flag(const char *k) { prop(k, "", 0); }
  void text(const char *k, const char *v, u32 l = 0) { prop(k, v, l ? l : len(v) + 1); }
  template <class... T> void cells(const char *k, T... v) { u32 a[] = {be((u32)v)...}; prop(k, a, sizeof a); }
};
static void unit_name(char *o, const char *nm, u64 a) {
  u32 n = 0; while (nm[n]) { o[n] = nm[n]; n++; } o[n++] = '@'; char h[16]; u32 k = 0;
  do { h[k++] = "0123456789abcdef"[a & 15]; a >>= 4; } while (a); while (k) o[n++] = h[--k]; o[n] = 0;
}
static u32 build_fdt(u8 *out, u32 mem_bytes, u64 initrd, u32 initrd_len, const char *args, const u8 *seed, u32 seed_len) {
  static Fdt f; f = Fdt{}; f.b = out + 64; mset(out, 0, 64); char nm[48];
  static const char isa_ext[] = "i\0m\0a\0f\0d\0c\0zicboz\0zicntr\0zicsr\0zifencei\0sstc";
  f.begin(""); f.cells("#address-cells", 2); f.cells("#size-cells", 2); f.text("compatible", "scuba,vm"); f.text("model", "scuba-os virtual machine");
  f.begin("chosen"); f.cells("#address-cells", 2); f.cells("#size-cells", 2); f.flag("ranges"); f.text("bootargs", args);
  if (initrd_len) { f.cells("linux,initrd-start", initrd >> 32, initrd); f.cells("linux,initrd-end", (initrd + initrd_len) >> 32, initrd + initrd_len); }
  if (seed_len) f.prop("rng-seed", seed, seed_len);
  if (S.fb_w) {
    u64 fb = RAM_BASE + S.fb_off; unit_name(nm, "framebuffer", fb); f.begin(nm); f.text("compatible", "simple-framebuffer");
    f.cells("reg", fb >> 32, fb, 0, S.fb_w * S.fb_h * 4); f.cells("width", S.fb_w); f.cells("height", S.fb_h); f.cells("stride", S.fb_w * 4); f.text("format", "x8r8g8b8"); f.end();
  }
  f.end();
  unit_name(nm, "memory", RAM_BASE); f.begin(nm); f.text("device_type", "memory"); f.cells("reg", RAM_BASE >> 32, RAM_BASE, 0, mem_bytes); f.end();
  f.begin("cpus"); f.cells("#address-cells", 1); f.cells("#size-cells", 0); f.cells("timebase-frequency", TICK_HZ);
  f.begin("cpu@0"); f.text("device_type", "cpu"); f.cells("reg", 0); f.text("status", "okay"); f.text("compatible", "riscv"); f.text("mmu-type", "riscv,sv39");
  f.text("riscv,isa", "rv64imafdc_zicboz_zicntr_zicsr_zifencei_sstc"); f.text("riscv,isa-base", "rv64i"); f.prop("riscv,isa-extensions", isa_ext, sizeof isa_ext); f.cells("riscv,cboz-block-size", 64);
  f.begin("interrupt-controller"); f.cells("#interrupt-cells", 1); f.flag("interrupt-controller"); f.text("compatible", "riscv,cpu-intc"); f.cells("phandle", 1); f.end(); f.end(); f.end();
  f.begin("soc"); f.cells("#address-cells", 2); f.cells("#size-cells", 2); f.text("compatible", "simple-bus"); f.flag("ranges");
  unit_name(nm, "plic", PLIC_BASE); f.begin(nm); f.text("compatible", "sifive,plic-1.0.0\0riscv,plic0", 31); f.cells("reg", 0, PLIC_BASE, 0, 0x400000); f.flag("interrupt-controller");
  f.cells("#interrupt-cells", 1); f.cells("#address-cells", 0); f.cells("interrupts-extended", 1, 11, 1, 9); f.cells("riscv,ndev", 31); f.cells("phandle", 2); f.end();
  unit_name(nm, "rtc", RTC_BASE); f.begin(nm); f.text("compatible", "google,goldfish-rtc"); f.cells("reg", 0, RTC_BASE, 0, 0x100); f.cells("interrupts", 20); f.cells("interrupt-parent", 2); f.end();
  for (u32 i = 0; i < N_DEV; i++) {
    if ((i == DEV_VDA || i == DEV_VDB) && !disk_present(i - DEV_VDA)) continue;
    if (!S.vd[i].id || ((i == DEV_KBD || i == DEV_PTR) && !S.fb_w)) continue;
    u64 a = VIRTIO_BASE + i * 0x1000; unit_name(nm, "virtio_mmio", a); f.begin(nm); f.text("compatible", "virtio,mmio"); f.cells("reg", 0, a, 0, 0x1000); f.cells("interrupts", i + 1); f.cells("interrupt-parent", 2); f.end();
  }
  f.end(); f.end(); f.w(9);
  const u32 st = f.n; mcpy(f.b + f.n, f.s, f.sn);
  const u32 total = 64 + st + f.sn, hdr[10] = {0xd00dfeed, total, 64, 64 + st, 40, 17, 16, 0, f.sn, st};
  for (u32 i = 0; i < 10; i++) { u32 v = Fdt::be(hdr[i]); mcpy(out + 4 * i, &v, 4); }
  return total;
}
