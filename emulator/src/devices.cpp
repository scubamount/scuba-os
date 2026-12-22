// CLINT, PLIC, RTC and virtio-mmio devices.
static void plic_update() {
  for (u32 c = 0; c < 2; c++) {
    u32 p = S.plic_level & ~S.plic_claimed & S.plic_en[c], hit = 0;
    for (u32 q = p; q; q &= q - 1) if (S.prio[__builtin_ctz(q)] > S.plic_thr[c]) { hit = 1; break; }
    const u32 bit = c ? IP_SEI : IP_MEI; hwip = hit ? hwip | bit : hwip & ~bit;
  }
  if (irq_ready()) E.kick = 1;
}
static u32 plic_claim(u32 c) {
  u32 p = S.plic_level & ~S.plic_claimed & S.plic_en[c], best = 0, bp = 0;
  for (; p; p &= p - 1) { u32 i = (u32)__builtin_ctz(p); if (S.prio[i] > bp) { bp = S.prio[i]; best = i; } }
  if (best) { S.plic_claimed |= 1u << best; plic_update(); }
  return best;
}
static void irq_line(u32 n, bool on) { S.plic_level = on ? S.plic_level | 1u << n : S.plic_level & ~(1u << n); plic_update(); }

// ---- limits on the work that a guest can cause in the host ----
// A run returns to the host after about 1 MiB of output. Queues with more in them go on at the next run.
// A notify handles at most one ring of requests: a guest can place its rings so that a queue never gets empty.
constexpr u64 IO_MAX = 1 << 20, BLK_MAX = 16 << 20;  // Linux sends at most 8 MiB in one disk request here
static bool io_full() { return E.io >= IO_MAX; }
static void io_add(u64 n) { E.io += n; if (io_full()) E.kick = 1; }

// ---- virtqueues ----
struct Seg { u8 *p; u64 pa; u32 len; };
struct Chain { u16 head; u32 no, ni; u64 in_len, out_len; Seg out[130], in[130]; };
static Chain ch;
static BlkReq breq[256];
enum { DEV_CONSOLE, DEV_VDA, DEV_VDB, DEV_KBD, DEV_PTR, DEV_NET, N_DEV };

static void dev_raise(VDev &d, u32 why) { d.isr |= why; irq_line(d.slot + 1, true); }
static void dev_broken(VDev &d) { d.status |= 64; dev_raise(d, 2); }
static bool vq_more(VQ &q) { u8 *a = q.ready ? gpa(q.avail, 4, false) : nullptr; return a && *(u16 *)(a + 2) != q.last; }
static bool vq_pop(VDev &d, VQ &q) {
  if (!vq_more(q)) return false;
  u8 *a = gpa(q.avail + 4 + 2 * (q.last & (q.num - 1)), 2, false), *t = gpa(q.desc, 16 * q.num, false);
  if (!a || !t) { dev_broken(d); return false; }
  u32 i = *(u16 *)a; ch.head = (u16)i; ch.no = ch.ni = 0; ch.in_len = ch.out_len = 0;
  for (u32 n = 0;; n++) {
    if (i >= q.num || n >= q.num || ch.no >= 130 || ch.ni >= 130) { dev_broken(d); return false; }
    u8 *e = t + 16 * i; u64 pa = *(u64 *)e; u32 len = *(u32 *)(e + 8); u16 fl = *(u16 *)(e + 12);
    u8 *p = gpa(pa, len, fl & 2); if (!p || (fl & 4)) { dev_broken(d); return false; }
    if (fl & 2) { ch.in[ch.ni++] = {p, pa, len}; ch.in_len += len; } else { ch.out[ch.no++] = {p, pa, len}; ch.out_len += len; }
    if (!(fl & 1)) break;
    i = *(u16 *)(e + 14);
  }
  q.last++; return true;
}
static void vq_push(VDev &d, VQ &q, u16 head, u32 len) {
  u8 *u = gpa(q.used, 4, true); if (!u) return dev_broken(d);
  u16 idx = *(u16 *)(u + 2); u8 *e = gpa(q.used + 4 + 8 * (idx & (q.num - 1)), 8, true); if (!e) return dev_broken(d);
  *(u32 *)e = head; *(u32 *)(e + 4) = len; *(u16 *)(u + 2) = (u16)(idx + 1);
  u8 *a = gpa(q.avail, 2, false); if (a && !(*(u16 *)a & 1)) dev_raise(d, 1);
}
static u32 chain_out(u32 skip, u8 *dst, u32 cap) {
  u32 n = 0; for (u32 i = 0; i < ch.no && n < cap; i++) { Seg s = ch.out[i]; if (skip >= s.len) { skip -= s.len; continue; } u32 k = s.len - skip; if (k > cap - n) k = cap - n; mcpy(dst + n, s.p + skip, k); n += k; skip = 0; }
  return n;
}
static u32 chain_in(const u8 *src, u32 len) {
  u32 n = 0; for (u32 i = 0; i < ch.ni && n < len; i++) { u32 k = ch.in[i].len; if (k > len - n) k = len - n; mcpy(ch.in[i].p, src + n, k); n += k; }
  return n;
}

// ---- console: port 0 terminal, port 1 agent ----
static u32 con_rxq(u32 port) { return port ? 4 : 0; }
static void con_pump(u32 port) {
  VDev &d = S.vd[DEV_CONSOLE]; VQ &q = d.q[con_rxq(port)]; Ring &r = S.rx[port];
  for (u32 left = q.num; left && r.r != r.w && vq_pop(d, q); left--) {
    u32 n = 0;
    for (u32 i = 0; i < ch.ni; i++) for (u32 k = 0; k < ch.in[i].len && r.r != r.w; k++, n++) ch.in[i].p[k] = r.b[r.r++ & 65535];
    vq_push(d, q, ch.head, n);
  }
}
static void con_ctrl_send(u32 id, u16 ev, u16 val) { if (S.ctrl_n < 16) { u8 *m = S.ctrl_q[S.ctrl_n++]; mcpy(m, &id, 4); mcpy(m + 4, &ev, 2); mcpy(m + 6, &val, 2); } }
static void con_ctrl_pump() {
  VDev &d = S.vd[DEV_CONSOLE]; u32 i = 0; static const char name[] = "org.scuba.agent";
  for (; i < S.ctrl_n && vq_pop(d, d.q[2]); i++) {
    u8 b[8 + sizeof name]; mcpy(b, S.ctrl_q[i], 8); u32 n = 8;
    if (b[4] == 7) { mcpy(b + 8, name, sizeof name - 1); n += sizeof name - 1; }
    vq_push(d, d.q[2], ch.head, chain_in(b, n));
  }
  for (u32 k = i; k < S.ctrl_n; k++) mcpy(S.ctrl_q[k - i], S.ctrl_q[k], 8);
  S.ctrl_n -= i;
}
static void con_notify(u32 qi) {
  VDev &d = S.vd[DEV_CONSOLE]; VQ &q = d.q[qi]; u32 left = q.num;
  if (qi == 1 || qi == 5) { if (qi == 5) E.agent_out = 1; for (; left && !io_full() && vq_pop(d, q); left--) { if (ch.out_len > IO_MAX) return dev_broken(d); io_add(ch.out_len); for (u32 i = 0; i < ch.no; i++) if (ch.out[i].len) host_console_out(qi == 5, ch.out[i].p, ch.out[i].len); vq_push(d, q, ch.head, 0); } }
  else if (qi == 3) {
    for (; left && vq_pop(d, q); left--) {
      u8 m[8]; if (chain_out(0, m, 8) == 8) {
        u32 id; u16 ev, val; mcpy(&id, m, 4); mcpy(&ev, m + 4, 2); mcpy(&val, m + 6, 2);
        if (ev == 0 && val) { con_ctrl_send(0, 1, 0); con_ctrl_send(1, 1, 0); }
        else if (ev == 3 && id < 2) { if (id == 0) con_ctrl_send(0, 4, 1); else con_ctrl_send(1, 7, 1); con_ctrl_send(id, 6, 1); }
        else if (ev == 6 && id < 2) S.port_open[id] = (u8)val;
      }
      vq_push(d, q, ch.head, 0);
    }
    con_ctrl_pump();
  } else if (qi == 2) con_ctrl_pump(); else con_pump(qi == 4);
}

// ---- block ----
enum { BLK_LIVE = 1, BLK_ORPHAN = 2 };  // orphan: the guest reset the device while the host worked
static void blk_finish(u32 tag, bool ok) {
  BlkReq &r = breq[tag]; VDev &d = S.vd[DEV_VDA + r.dev]; const bool live = r.used == BLK_LIVE; r.used = 0; S.blk_inflight--;
  if (!r.write) for (u32 i = 0; i < r.nseg; i++) gpa(RAM_BASE + r.seg[i].ptr, r.seg[i].len, true);
  if (!live) return;
  u8 *st = gpa(r.status_pa, 1, true); if (st) *st = ok ? 0 : 1;
  vq_push(d, d.q[0], r.head, r.len + 1);
}
static void blk_notify(u32 dev) {
  VDev &d = S.vd[DEV_VDA + dev];
  for (u32 left = d.q[0].num; left && !io_full(); left--) {
    u32 tag = 0; while (tag < 256 && breq[tag].used) tag++;
    if (tag == 256 || !vq_pop(d, d.q[0])) return;
    u8 h[16]; if (chain_out(0, h, 16) != 16 || !ch.ni || ch.in[ch.ni - 1].len != 1) return dev_broken(d);
    u32 type; u64 sector; mcpy(&type, h, 4); mcpy(&sector, h + 8, 8);
    Seg st = ch.in[ch.ni - 1]; BlkReq &r = breq[tag]; r.used = BLK_LIVE; r.dev = (u8)dev; r.head = ch.head; r.status_pa = st.pa; r.nseg = 0; r.len = 0; r.write = type == SC_BLK_WRITE; S.blk_inflight++;
    if (type == 8) { static const char id[2][20] = {"scuba-root", "scuba-data"}; if (ch.ni > 1) { u32 n = ch.in[0].len < 20 ? ch.in[0].len : 20; mcpy(ch.in[0].p, id[dev], n); r.len = n; } blk_finish(tag, true); continue; }
    if (type != SC_BLK_READ && type != SC_BLK_WRITE && type != SC_BLK_FLUSH) { *st.p = 2; r.used = 0; S.blk_inflight--; vq_push(d, d.q[0], ch.head, 1); continue; }
    u64 total = 0; const bool wr = type == SC_BLK_WRITE; const u32 n = wr ? ch.no : ch.ni - 1; const Seg *sg = wr ? ch.out : ch.in;
    u32 skip = wr ? 16 : 0;  // the header, which can end in any descriptor
    if (type != SC_BLK_FLUSH) for (u32 i = 0; i < n; i++) { const u32 k = skip < sg[i].len ? skip : sg[i].len, len = sg[i].len - k; skip -= k; if (len) r.seg[r.nseg++] = {(u32)(sg[i].p - ram) + k, len}; total += len; }
    if (!wr) r.len = (u32)total;
    if ((total & 511) || total > BLK_MAX || sector > S.disk_sectors[dev] || total / 512 > S.disk_sectors[dev] - sector || (wr && S.disk_ro[dev])) { r.nseg = 0; r.len = 0; blk_finish(tag, false); continue; }
    io_add(total / 16);
    i32 rc = host_blk(dev, type, (u32)sector, r.seg, r.nseg, tag);
    if (rc != 1) blk_finish(tag, rc == 0);
  }
}

// ---- input ----
static void in_pump(u32 i) {
  VDev &d = S.vd[DEV_KBD + i];
  while (S.inr[i] != S.inw[i] && vq_pop(d, d.q[0])) { InEv ev = S.inq[i][S.inr[i]++ & (INQ - 1)]; vq_push(d, d.q[0], ch.head, chain_in((u8 *)&ev, 8)); }
}
static u8 in_cfg(u32 i, u32 off) {
  static u8 b[136]; const u32 sel = S.in_sel[i] & 255, sub = S.in_sel[i] >> 8 & 255; u32 n = 0; mset(b, 0, sizeof b); u8 *p = b + 8;
  static const char *const nm[2] = {"scuba keyboard", "scuba pointer"};
  if (sel == 1) for (; nm[i][n]; n++) p[n] = (u8)nm[i][n];
  else if (sel == 3) { static const u16 ids[4] = {6, 0x5c0b, 1, 1}; mcpy(p, ids, 8); p[4] = (u8)(i + 1); n = 8; }
  else if (sel == 0x10 && i == 1) { p[0] = 2; n = 1; }  // INPUT_PROP_DIRECT
  else if (sel == 0x11) {
    if (i == 0 && sub == 1) { mset(p, 0xff, 31); p[0] = 0xfe; n = 31; }
    if (i == 0 && sub == 0x14) n = 0;
    if (i == 1 && sub == 1) { p[0x110 / 8] = 0x1f; n = 0x110 / 8 + 1; }
    if (i == 1 && sub == 2) { p[0] = 1 << 6; p[1] = 1; n = 2; }
    if (i == 1 && sub == 3) { p[0] = 3; n = 1; }
  } else if (sel == 0x12 && i == 1 && sub < 2) { u32 mx = 32767; mcpy(p + 4, &mx, 4); n = 20; }
  b[0] = (u8)sel; b[1] = (u8)sub; b[2] = (u8)n; return off < 136 ? b[off] : 0;
}

// ---- net ----
static void net_notify(u32 qi) {
  VDev &d = S.vd[DEV_NET]; if (qi != 1) return;
  for (u32 left = d.q[1].num; left && !io_full() && vq_pop(d, d.q[1]); left--) { u32 n = chain_out(12, scratch, 2048); if (n) host_net_tx(scratch, n); io_add(n); vq_push(d, d.q[1], ch.head, 0); }
}

static u8 cfg_byte(u32 i, u32 off) {
  u8 b[32]; mset(b, 0, sizeof b);
  switch (i) {
    case DEV_CONSOLE: { u16 c = 80, r = 24; u32 np = 2; mcpy(b, &c, 2); mcpy(b + 2, &r, 2); mcpy(b + 4, &np, 4); break; }
    case DEV_VDA: case DEV_VDB: { u32 sm = 126, bs = 512; mcpy(b, &S.disk_sectors[i - DEV_VDA], 8); mcpy(b + 12, &sm, 4); mcpy(b + 20, &bs, 4); break; }
    case DEV_KBD: case DEV_PTR: return in_cfg(i - DEV_KBD, off);
    case DEV_NET: { static const u8 mac[8] = {0x52, 0x54, 0, 0x5c, 0x0b, 0xa1, 1, 0}; mcpy(b, mac, 8); break; }
  }
  return off < 32 ? b[off] : 0;
}
static void dev_notify(u32 i, u32 q) {
  if (q >= 6 || !(S.vd[i].status & 4)) return;
  switch (i) { case DEV_CONSOLE: con_notify(q); break; case DEV_VDA: case DEV_VDB: if (!q) blk_notify(i - DEV_VDA); break;
    case DEV_KBD: case DEV_PTR: if (!q) in_pump(i - DEV_KBD); else { VDev &d = S.vd[i]; if (q == 1) for (u32 left = d.q[1].num; left && vq_pop(d, d.q[1]); left--) vq_push(d, d.q[1], ch.head, 0); } break; case DEV_NET: net_notify(q); break; }
}
// Continue the queues that an earlier run left when it reached IO_MAX. A device may look at a queue without a notify.
static void devices_resume() {
  static const u8 out[][2] = {{DEV_CONSOLE, 1}, {DEV_CONSOLE, 5}, {DEV_VDA, 0}, {DEV_VDB, 0}, {DEV_NET, 1}};
  for (auto &t : out) if (vq_more(S.vd[t[0]].q[t[1]])) dev_notify(t[0], t[1]);
}
static u32 virtio_read(u32 i, u32 r, u32 size) {
  VDev &d = S.vd[i];
  if (r >= 0x100) { u32 v = 0; for (u32 k = 0; k < size && k < 4; k++) v |= (u32)cfg_byte(i, r - 0x100 + k) << (8 * k); return v; }
  switch (r) {
    case 0x00: return 0x74726976; case 0x04: return 2; case 0x08: return d.id; case 0x0c: return 0x5c0ba;
    case 0x10: return d.fsel < 2 ? (u32)(d.feat >> (32 * d.fsel)) : 0; case 0x34: return d.qsel < 6 ? 256 : 0;
    case 0x44: return d.qsel < 6 ? d.q[d.qsel].ready : 0; case 0x60: return d.isr; case 0x70: return d.status; case 0xfc: return d.gen;
  }
  return 0;
}
static void virtio_write(u32 i, u32 r, u32 v) {
  VDev &d = S.vd[i]; VQ *q = d.qsel < 6 ? &d.q[d.qsel] : nullptr;
  auto lo = [v](u64 &f) { f = (f & ~0xffffffffull) | v; }; auto hi = [v](u64 &f) { f = (f & 0xffffffffull) | (u64)v << 32; };
  if (!d.id) return;  // an empty slot
  if (r >= 0x100) { if (i == DEV_KBD || i == DEV_PTR) { u32 &s = S.in_sel[i - DEV_KBD]; if (r == 0x100) s = (s & 0xff00) | (v & 255); if (r == 0x101) s = (s & 0xff) | (v & 255) << 8; } return; }
  switch (r) {
    case 0x14: d.fsel = v; break; case 0x24: d.dfsel = v; break; case 0x20: if (d.dfsel == 0) lo(d.drv); else if (d.dfsel == 1) hi(d.drv); break;
    case 0x30: d.qsel = v; break; case 0x38: if (q && v && v <= 256 && !(v & (v - 1))) q->num = v; break; case 0x44: if (q) q->ready = v & 1; break;
    case 0x50: dev_notify(i, v); break; case 0x64: d.isr &= ~v; if (!d.isr) irq_line(d.slot + 1, false); break;
    case 0x70: if (v) d.status = v; else { d.status = d.isr = 0; mset(d.q, 0, sizeof d.q); if (i == DEV_VDA || i == DEV_VDB) for (auto &b : breq) if (b.used && b.dev == i - DEV_VDA) b.used = BLK_ORPHAN; irq_line(d.slot + 1, false); } break;
    case 0x80: if (q) lo(q->desc); break; case 0x84: if (q) hi(q->desc); break; case 0x90: if (q) lo(q->avail); break; case 0x94: if (q) hi(q->avail); break;
    case 0xa0: if (q) lo(q->used); break; case 0xa4: if (q) hi(q->used); break;
  }
}
static void devices_identify() {
  static const u32 ids[N_DEV] = {3, 2, 2, 18, 18, 1};
  for (u32 i = 0; i < N_DEV; i++) { S.vd[i].slot = i; S.vd[i].id = i == DEV_NET && !(S.flags & SC_FLAG_NET) ? 0 : ids[i]; }
}
static void devices_init() {
  devices_identify(); for (auto &d : S.vd) d.feat = 1ull << 32;
  S.vd[DEV_CONSOLE].feat |= 2; S.vd[DEV_NET].feat |= 1 << 5;
  for (auto &r : breq) r.used = 0;
}
static bool disk_present(u32 i) { return S.disk_sectors[i] != 0; }

// ---- bus ----
static u64 dev_read(u64 pa, u32 size, bool *ok) {
  if (pa >= VIRTIO_BASE && pa < VIRTIO_BASE + N_DEV * 0x1000) return virtio_read((u32)(pa - VIRTIO_BASE) >> 12, pa & 0xfff, size);
  if (pa >= PLIC_BASE && pa < PLIC_BASE + 0x400000) {
    u32 o = (u32)(pa - PLIC_BASE); if (o < 128) return S.prio[o / 4]; if (o == 0x1000) return S.plic_level & ~S.plic_claimed;
    if (o == 0x2000 || o == 0x2080) return S.plic_en[o >> 7 & 1];
    if (o >= 0x200000 && o < 0x202000) { u32 c = o >> 12 & 1; if (!(o & 0xfff)) return S.plic_thr[c]; if ((o & 0xfff) == 4) return plic_claim(c); } return 0; }
  if (pa >= CLINT_BASE && pa < CLINT_BASE + 0x10000) {
    u32 o = (u32)(pa - CLINT_BASE); if (o == 0) return S.msip; u64 v = o >= 0xbff8 ? get_time() : o >= 0x4000 && o < 0x4008 ? S.mtimecmp : 0; return size == 8 ? v : v >> (o & 4 ? 32 : 0) & 0xffffffff; }
  if (pa >= RTC_BASE && pa < RTC_BASE + 0x100) { if (!(pa & 0xff)) { u64 t = (u64)(S.epoch_ns + (i64)get_time() * 100); S.rtc_hi = (u32)(t >> 32); return (u32)t; } return (pa & 0xff) == 4 ? S.rtc_hi : 0; }
  *ok = false; return 0;
}
static void dev_write(u64 pa, u32 size, u64 v, bool *ok) {
  if (pa >= VIRTIO_BASE && pa < VIRTIO_BASE + N_DEV * 0x1000) return virtio_write((u32)(pa - VIRTIO_BASE) >> 12, pa & 0xfff, (u32)v);
  if (pa >= PLIC_BASE && pa < PLIC_BASE + 0x400000) {
    u32 o = (u32)(pa - PLIC_BASE), w = (u32)v; if (o < 128) S.prio[o / 4] = w & 7; else if (o == 0x2000 || o == 0x2080) S.plic_en[o >> 7 & 1] = w & ~1u;
    else if (o >= 0x200000 && o < 0x202000) { u32 c = o >> 12 & 1; if (!(o & 0xfff)) S.plic_thr[c] = w & 7; else if ((o & 0xfff) == 4 && w < 32) S.plic_claimed &= ~(1u << w); }
    return plic_update(); }
  if (pa >= CLINT_BASE && pa < CLINT_BASE + 0x10000) {
    u32 o = (u32)(pa - CLINT_BASE); if (o == 0) S.msip = v & 1;
    else if (o >= 0x4000 && o < 0x4008) { if (size == 8) S.mtimecmp = v; else if (o & 4) S.mtimecmp = (S.mtimecmp & 0xffffffff) | v << 32; else S.mtimecmp = (S.mtimecmp & ~0xffffffffull) | (u32)v; }
    update_timers(); E.kick = 1; return; }
  if (pa >= RTC_BASE && pa < RTC_BASE + 0x100) return;
  *ok = false;
}
