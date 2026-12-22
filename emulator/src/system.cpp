// Traps, interrupts, CSRs, time and the built-in SBI.
static u32 hwip;  // interrupt lines driven by hardware: MSIP, MTIP, STIP, SEIP, MEIP
INLINE u64 now_insns() { return S.insns + (u64)((i64)E.slice - E.budget - E.adj); }
static u64 get_time() {
  u64 t = S.time_base + (now_insns() - S.time_insns) / S.ipt;
  if (t < S.time_last) t = S.time_last;
  return S.time_last = t;
}
INLINE bool stce() { return S.menvcfg >> 63; }
static void update_timers() {
  u64 t = get_time(); hwip &= ~(u32)(IP_MTI | IP_STI | IP_MSI);
  if (t >= S.mtimecmp) hwip |= IP_MTI;
  if (stce() && t >= S.stimecmp) hwip |= IP_STI;
  if (S.msip) hwip |= IP_MSI;
}
INLINE u64 mip_eff() { return S.mip | hwip; }
static int irq_pick() {  // interrupt to take now, or -1
  u64 p = mip_eff() & S.mie; if (!p) return -1;
  u64 m = p & ~S.mideleg, s = p & S.mideleg, q = 0;
  if (m && (S.priv < 3 || (S.mstatus & MS_MIE))) q = m;
  else if (s && (S.priv < 1 || (S.priv == 1 && (S.mstatus & MS_SIE)))) q = s;
  static const u8 order[6] = {11, 3, 7, 9, 1, 5};
  for (u8 i : order) if (q >> i & 1) return i;
  return -1;
}
INLINE bool irq_ready() { return (mip_eff() & S.mie) && irq_pick() >= 0; }

static void set_fs() { S.fs_on = (S.mstatus & MS_FS) != 0; S.fs_dirty = (S.mstatus & MS_FS) == MS_FS; }
INLINE u64 mstatus_read() {
  u64 v = S.mstatus; if (S.fs_dirty) v |= MS_FS;
  if ((v & MS_FS) == MS_FS) v |= MS_SD;
  return v | MS_XL;
}
static u64 take_trap(u64 epc, u32 cause, u64 tval, bool irq) {
  E.n_trap++; if (irq) E.n_irq++;
  S.resv = ~0ull;
  const u64 c = cause | (irq ? 1ull << 63 : 0), del = irq ? S.mideleg : S.medeleg; u64 vec;
  if (S.priv <= 1 && (del >> cause & 1)) {
    S.scause = c; S.sepc = epc; S.stval = tval;
    u64 m = S.mstatus & ~(MS_SPIE | MS_SIE | MS_SPP);
    if (S.mstatus & MS_SIE) m |= MS_SPIE;
    if (S.priv) m |= MS_SPP;
    S.mstatus = m; S.priv = 1; vec = S.stvec;
  } else {
    S.mcause = c; S.mepc = epc; S.mtval = tval;
    u64 m = S.mstatus & ~(MS_MPIE | MS_MIE | MS_MPP);
    if (S.mstatus & MS_MIE) m |= MS_MPIE;
    S.mstatus = m | (u64)S.priv << 11; S.priv = 3; vec = S.mtvec;
  }
  update_mode();
  return (vec & ~3ull) + ((vec & 1) && irq ? 4 * cause : 0);
}
static u64 do_sret() {
  u64 m = S.mstatus; u32 p = (m & MS_SPP) ? 1 : 0;
  m = (m & ~(MS_SIE | MS_SPP | MS_MPRV)) | ((m & MS_SPIE) ? MS_SIE : 0) | MS_SPIE;
  S.mstatus = m; S.priv = p; update_mode(); return S.sepc;
}
static u64 do_mret() {
  u64 m = S.mstatus; u32 p = (m >> 11) & 3;
  m = (m & ~(MS_MIE | MS_MPP)) | ((m & MS_MPIE) ? MS_MIE : 0) | MS_MPIE; if (p != 3) m &= ~MS_MPRV;
  S.mstatus = m; S.priv = p; update_mode(); return S.mepc;
}

static void write_mstatus(u64 v, u64 mask) {
  u64 cur = mstatus_read(), n = (cur & ~mask) | (v & mask);
  if (((n >> 11) & 3) == 2) n = (n & ~MS_MPP) | (cur & MS_MPP);
  u64 d = n ^ cur; S.mstatus = n & ~(MS_SD | MS_XL); set_fs();
  if (d & MS_MXR) for (auto &s : spaces) tlb_clear(&s.r[0][0], 3 * TLB_N);
  if (d & (MS_SUM | MS_MPRV | MS_MPP)) update_mode();
  if (irq_ready()) E.kick = 1;
}
constexpr u64 MIDELEG_OK = IP_SSI | IP_STI | IP_SEI, MEDELEG_OK = 0xb3ff, MIE_OK = 0xaaa;

static bool csr_rw(u32 n, bool wr, u64 v, u64 *old) {
  if (((n >> 8) & 3) > S.priv || (wr && (n >> 10) == 3)) return false;
#define RW(field, mask) { *old = (field); if (wr) (field) = v & (mask); return true; }
  auto counter_ok = [&](u32 b) { return S.priv == 3 || ((S.mcounteren >> b & 1) && (S.priv == 1 || (S.scounteren >> b & 1))); };
  switch (n) {
    case 0x001: case 0x002: case 0x003: {
      if (!S.fs_on) return false;
      *old = n == 1 ? S.fflags : n == 2 ? S.frm : S.fflags | S.frm << 5;
      if (wr) { S.fs_dirty = 1; if (n == 1) S.fflags = v & 31; else if (n == 2) S.frm = v & 7; else { S.fflags = v & 31; S.frm = v >> 5 & 7; } }
      return true; }
    case 0xC00: case 0xC02: if (!counter_ok(n & 31)) return false; *old = now_insns() - 1 + S.insn_adj; return true;  // excludes this instruction
    case 0xC01: if (!counter_ok(1)) return false; *old = get_time(); return true;
    case 0xB00: case 0xB02: *old = now_insns() - 1 + S.insn_adj; if (wr) S.insn_adj = v - now_insns(); return true;
    case 0x100: *old = mstatus_read() & (SSTATUS_MASK | MS_SD | (2ull << 32)); if (wr) write_mstatus(v, SSTATUS_MASK); return true;
    case 0x104: *old = S.mie & S.mideleg; if (wr) { S.mie = (S.mie & ~S.mideleg) | (v & S.mideleg); if (irq_ready()) E.kick = 1; } return true;
    case 0x144: *old = mip_eff() & S.mideleg; if (wr) { u64 m = S.mideleg & IP_SSI; S.mip = (S.mip & ~m) | (v & m); if (irq_ready()) E.kick = 1; } return true;
    case 0x105: RW(S.stvec, ~2ull) case 0x106: RW(S.scounteren, 7) case 0x10A: RW(S.senvcfg, 0xf1)
    case 0x140: RW(S.sscratch, ~0ull) case 0x141: RW(S.sepc, ~1ull) case 0x142: RW(S.scause, ~0ull) case 0x143: RW(S.stval, ~0ull)
    case 0x14D: if (S.priv < 3 && (!stce() || !(S.mcounteren & 2))) return false; *old = S.stimecmp; if (wr) { S.stimecmp = v; update_timers(); E.kick = 1; } return true;
    case 0x180: if (S.priv == 1 && (S.mstatus & MS_TVM)) return false; *old = S.satp; if (wr && ((v >> 60) == 0 || (v >> 60) == 8)) set_satp(v); return true;
    case 0x300: *old = mstatus_read(); if (wr) write_mstatus(v, SSTATUS_MASK | MS_MIE | MS_MPIE | MS_MPP | MS_MPRV | MS_TVM | MS_TW | MS_TSR); return true;
    case 0x301: *old = 2ull << 62 | 0x14112d; return true;  // I M A F D C S U
    case 0x302: RW(S.medeleg, MEDELEG_OK) case 0x303: RW(S.mideleg, MIDELEG_OK)
    case 0x304: *old = S.mie; if (wr) { S.mie = v & MIE_OK; if (irq_ready()) E.kick = 1; } return true;
    case 0x305: RW(S.mtvec, ~2ull) case 0x306: RW(S.mcounteren, 7)
    case 0x30A: *old = S.menvcfg; if (wr) { S.menvcfg = v & (1ull << 63 | 0xf1); update_timers(); } return true;
    case 0x320: RW(S.mcountinhibit, 5)
    case 0x340: RW(S.mscratch, ~0ull) case 0x341: RW(S.mepc, ~1ull) case 0x342: RW(S.mcause, ~0ull) case 0x343: RW(S.mtval, ~0ull)
    case 0x344: *old = mip_eff(); if (wr) { u64 m = IP_SSI | IP_SEI | (stce() ? 0 : IP_STI); S.mip = (S.mip & ~m) | (v & m); if (irq_ready()) E.kick = 1; } return true;
    case 0xF11: case 0xF12: case 0xF13: case 0xF14: case 0xF15: *old = 0; return true;
    case 0x7A0: *old = ~0ull; return true;             // no debug triggers
    case 0x7A1: case 0x7A2: case 0x7A3: *old = 0; return true;
  }
  if ((n >= 0x3A0 && n <= 0x3EF) || (n >= 0xB03 && n <= 0xB1F) || (n >= 0x323 && n <= 0x33F)) { *old = 0; return true; }  // PMP and HPM read as zero
  return false;
#undef RW
}
static NOINLINE bool csr_exec(const Op *op) {
  u32 in = (u32)op->imm, f3 = in >> 12 & 7, z = in >> 15 & 31; u64 src = f3 & 4 ? z : X(op->rs1), old = 0, v;
  const bool wr = (f3 & 3) == 1 || z;
  if ((f3 & 3) == 1) v = src;
  else { v = 0; if (wr) { // read-modify-write: mip and sip must not latch hardware lines
      u64 dummy; if (!csr_rw(in >> 20, false, 0, &dummy)) return fault(EXC_ILLEGAL, in);
      if ((in >> 20) == 0x344 || (in >> 20) == 0x144) dummy = S.mip; v = (f3 & 3) == 2 ? dummy | src : dummy & ~src; } }
  if (!csr_rw(in >> 20, wr, v, &old)) return fault(EXC_ILLEGAL, in);
  if (op->rd) X(op->rd) = old;
  return true;
}

static NOINLINE bool amo_exec(const Op *op) {
  const u32 f5 = (u32)op->imm >> 1; const bool d = op->imm & 1; const u64 va = X(op->rs1), b = X(op->rs2);
  u8 *h = amo_ptr(va, d ? 8 : 4, f5 == 2 ? ACC_R : ACC_W); if (!h) return false;
  if (f5 == 2) { S.resv = va; X(op->rd) = d ? *(u64 *)h : (u64)(i64) * (i32 *)h; X(0) = 0; return true; }
  if (f5 == 3) { bool ok = S.resv == va; S.resv = ~0ull; if (ok) { if (d) *(u64 *)h = b; else *(u32 *)h = (u32)b; } X(op->rd) = !ok; X(0) = 0; return true; }
  auto calc = [f5]<class T, class I_>(T o, T s, I_) -> T { switch (f5) { case 0: return o + s; case 1: return s; case 4: return o ^ s; case 8: return o | s; case 12: return o & s;
    case 16: return (I_)o < (I_)s ? o : s; case 20: return (I_)o > (I_)s ? o : s; case 24: return o < s ? o : s; default: return o > s ? o : s; } };
  u64 old;
  if (d) { u64 o = *(u64 *)h; *(u64 *)h = calc(o, b, (i64)0); old = o; } else { u32 o = *(u32 *)h; *(u32 *)h = calc(o, (u32)b, (i32)0); old = (u64)(i64)(i32)o; }
  if (op->rd) X(op->rd) = old;
  return true;
}
static NOINLINE bool cbo_zero_exec(u64 va, u32 raw) {
  if ((S.priv < 3 && !(S.menvcfg & 0x80)) || (S.priv == 0 && !(S.senvcfg & 0x80))) return fault(EXC_ILLEGAL, raw);
  u8 *h = amo_ptr(va, 8, ACC_W); if (!h) return false;
  mset(h, 0, 64); return true;
}

// ---- SBI ----
constexpr u64 SBI_NOTSUPP = (u64)-2, SBI_INVALID = (u64)-3;
static void io_add(u64 n);
static void sbi_call() {
  u64 *x = S.x; const u64 ext = x[17], fid = x[16]; u64 err = 0, val = 0;
  switch (ext) {
    case 0x10: switch (fid) {
      case 0: val = 0x2000000; break; case 1: val = 0x5342; break; case 2: val = SC_ABI_VERSION; break;
      case 3: { u64 e = x[10]; val = e == 0x10 || e == 0x54494D45 || e == 0x735049 || e == 0x52464E43 || e == 0x48534D || e == 0x53525354 || e == 0x4442434E; break; }
      default: break; } break;
    case 0x54494D45: S.stimecmp = x[10]; update_timers(); E.kick = 1; break;
    case 0x735049: S.mip |= IP_SSI; E.kick = 1; break;
    case 0x52464E43: if (fid) flush_all_spaces(); break;  // fid 0 is remote fence.i: decoded code is always coherent
    case 0x48534D: if (fid == 2) val = 0; else if (fid == 0) err = (u64)-6; else err = SBI_NOTSUPP; break;
    case 0x53525354: E.stop = x[10] == 0 ? (x[11] == 1 ? SC_RUN_PANIC : SC_RUN_POWEROFF) : SC_RUN_REBOOT; break;
    case 0x4442434E:
      if (fid == 0) { u32 n = x[10] > 65536 ? 65536 : (u32)x[10]; u8 *p = gpa(x[11], n, false); if (!p) { err = SBI_INVALID; break; } if (n) host_console_out(2, p, n); io_add(n); val = n; }
      else if (fid == 2) { u8 b = (u8)x[10]; scratch[0] = b; host_console_out(2, scratch, 1); io_add(1); }
      else if (fid != 1) err = SBI_NOTSUPP;
      break;
    default: err = SBI_NOTSUPP;
  }
  x[10] = err; x[11] = val;
}
