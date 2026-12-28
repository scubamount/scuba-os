// Guest memory, page flags, address translation and the software TLB.
static u8 *ram;                      // guest RAM in linear memory
static u32 ram_size, ram_pages;
static u8 pflags[MAX_PAGES];
static u8 scratch[65536] __attribute__((aligned(16)));

// Execution context that is derived from State and never saved.
static struct {
  TlbE *rt, *wt; JEntry *jc;        // active tables
  u32 cause; u64 tval;              // pending trap
  u32 kick;                         // leave at the next block end
  i32 slice; i64 adj; i32 budget;   // instruction accounting
  i32 stop, agent_out;              // SC_RUN_* reason, 0 = none; agent port wrote during this run
  u64 io;                           // work that the guest caused in the host during this run, in bytes
  u64 n_blocks, n_flush, n_trap, n_irq, n_walk;
} E;

static Space spaces[SLOTS + 1];      // last one: untranslated
static u64 slot_satp[SLOTS]; static u32 slot_next, slot_cur;
static bool slot_big[SLOTS][2];      // the TLB can hold parts of a page above 4 KiB, in the user half and the kernel half

static void inval_page(u32 page);    // decode.cpp

INLINE bool in_ram(u64 pa, u64 len) { return pa >= RAM_BASE && pa - RAM_BASE <= ram_size && len <= ram_size - (pa - RAM_BASE); }

// A page is about to be written by something other than the fast store path.
INLINE void touch_page(u32 p) {
  if (UNLIKELY(pflags[p] & SC_PAGE_CODE)) inval_page(p);
  pflags[p] |= SC_PAGE_DIRTY_SNAP | SC_PAGE_DIRTY_FB;
}
// The single checked door from guest-physical addresses to host pointers.
static u8 *gpa(u64 pa, u32 len, bool write) {
  if (UNLIKELY(!in_ram(pa, len))) return nullptr;
  u32 o = (u32)(pa - RAM_BASE);
  if (write && len) for (u32 p = o / PAGE; p <= (o + len - 1) / PAGE; p++) touch_page(p);
  return ram + o;
}

static void tlb_clear(TlbE *t, u32 n) { for (u32 i = 0; i < n; i++) t[i].tag = tlb_invalid(i); }  // `t` is the start of a table
static void jc_clear(Space &s) { for (u32 m = 0; m < 2; m++) for (u32 i = 0; i < JC_N; i++) s.jc[m][i].pc = JC_INVALID; }
static void space_clear(Space &s) { tlb_clear(&s.r[0][0], 6 * TLB_N); jc_clear(s); }
static void flush_wtlb() { for (auto &s : spaces) tlb_clear(&s.w[0][0], 3 * TLB_N); }
static void flush_all_spaces() { for (auto &s : spaces) space_clear(s); }

// Recompute active table pointers after a change of privilege, satp or mstatus.
static void update_mode() {
  bool sv39 = (S.satp >> 60) == 8;
  Space &fs = (S.priv == 3 || !sv39) ? spaces[SLOTS] : spaces[slot_cur];
  E.jc = fs.jc[S.priv == 0 ? 0 : 1];
  u32 p = S.priv;
  if (p == 3 && (S.mstatus & MS_MPRV)) p = (S.mstatus >> 11) & 3;
  Space &ds = (p == 3 || !sv39) ? spaces[SLOTS] : spaces[slot_cur];
  u32 m = p == 0 ? MODE_U : (S.mstatus & MS_SUM) ? MODE_SUM : MODE_S;
  E.rt = ds.r[m]; E.wt = ds.w[m];
}
static void set_satp(u64 v) {
  S.satp = v;
  if ((v >> 60) == 8) {
    u32 i = 0;
    while (i < SLOTS && slot_satp[i] != v) i++;
    if (i == SLOTS) { i = slot_next; slot_next = (slot_next + 1) % SLOTS; space_clear(spaces[i]); slot_big[i][0] = slot_big[i][1] = false; slot_satp[i] = v; }
    slot_cur = i;
  }
  update_mode();
}
static void sfence(bool has_va, u64 va, bool has_asid, u64 asid) {
  for (u32 i = 0; i < SLOTS; i++) {
    if (has_asid && ((slot_satp[i] >> 44) & 0xffff) != (asid & 0xffff)) continue;
    Space &s = spaces[i];
    if (has_va && !slot_big[i][va >> 63]) {  // a large page has many entries, and one address must flush them all
      u32 k = (va >> 12) & (TLB_N - 1);
      for (u32 m = 0; m < 3; m++) s.r[m][k].tag = s.w[m][k].tag = tlb_invalid(k);
      u64 vp = va >> 12;
      for (u32 m = 0; m < 2; m++) for (u32 j = 0; j < JC_N; j++) if ((s.jc[m][j].pc >> 12) == vp) s.jc[m][j].pc = JC_INVALID;
    } else { space_clear(s); slot_big[i][0] = slot_big[i][1] = false; }
  }
}

INLINE bool fault(u32 cause, u64 tval) { E.cause = cause; E.tval = tval; return false; }

// Sv39 walk. On success *pa holds the physical address.
static NOINLINE bool translate(u64 va, int acc, u32 priv, u64 *pa) {
  if (priv == 3 || (S.satp >> 60) != 8) { *pa = va; return true; }
  E.n_walk++;
  const u32 pf = acc == ACC_X ? EXC_FETCH_PAGE : acc == ACC_R ? EXC_LOAD_PAGE : EXC_STORE_PAGE;
  const u32 af = acc == ACC_X ? EXC_FETCH_ACCESS : acc == ACC_R ? EXC_LOAD_ACCESS : EXC_STORE_ACCESS;
  if ((u64)((i64)(va << 25) >> 25) != va) return fault(pf, va);
  u64 table = (S.satp & 0xfffffffffffull) << 12;
  for (int lvl = 2; lvl >= 0; lvl--) {
    u64 pa_pte = table + ((va >> (12 + 9 * lvl)) & 511) * 8;
    if (!in_ram(pa_pte, 8)) return fault(af, va);
    u64 *pp = (u64 *)(ram + (pa_pte - RAM_BASE)), pte = *pp;
    if (!(pte & 1) || ((pte & 6) == 4) || (pte >> 54)) return fault(pf, va);
    u64 ppn = (pte >> 10) & 0xfffffffffffull;
    if (!(pte & 0xe)) { if (pte & 0xd0) return fault(pf, va); table = ppn << 12; continue; }
    bool user = pte & 16;
    if (priv == 0 ? !user : (user && (acc == ACC_X || !(S.mstatus & MS_SUM)))) return fault(pf, va);
    bool ok = acc == ACC_X ? pte & 8 : acc == ACC_W ? pte & 4 : (pte & 2) || ((S.mstatus & MS_MXR) && (pte & 8));
    if (!ok) return fault(pf, va);
    if (lvl && (ppn & ((1u << (9 * lvl)) - 1))) return fault(pf, va);
    u64 np = pte | 0x40 | (acc == ACC_W ? 0x80 : 0);
    if (np != pte) { touch_page((u32)((pa_pte - RAM_BASE) / PAGE)); *pp = np; }
    if (lvl) slot_big[slot_cur][va >> 63] = true;
    u64 mask = (1ull << (12 + 9 * lvl)) - 1;
    *pa = ((ppn << 12) & ~mask) | (va & mask);
    return true;
  }
  return fault(pf, va);
}
INLINE u32 data_priv() { return (S.priv == 3 && (S.mstatus & MS_MPRV)) ? (S.mstatus >> 11) & 3 : S.priv; }

static u64 dev_read(u64 pa, u32 size, bool *ok);
static void dev_write(u64 pa, u32 size, u64 v, bool *ok);

static u64 slow_val;
static NOINLINE bool load_slow(u64 va, u32 size) {
  if (UNLIKELY(((va & (PAGE - 1)) + size) > PAGE)) {  // crosses a page: assemble from bytes
    u64 v = 0;
    for (u32 i = 0; i < size; i++) { if (!load_slow(va + i, 1)) return false; v |= (slow_val & 0xff) << (8 * i); }
    slow_val = v; return true;
  }
  u64 pa;
  if (!translate(va, ACC_R, data_priv(), &pa)) return false;
  if (LIKELY(in_ram(pa, size))) {
    u8 *h = ram + (pa - RAM_BASE);
    TlbE &e = E.rt[(va >> 12) & (TLB_N - 1)];
    e.tag = va & ~(u64)(PAGE - 1); e.add = (uptr)h - (uptr)va;
    u64 v = 0; mcpy(&v, h, size); slow_val = v; return true;
  }
  if (va & (size - 1)) return fault(EXC_LOAD_MIS, va);
  bool ok = true; slow_val = dev_read(pa, size, &ok);
  return ok ? true : fault(EXC_LOAD_ACCESS, va);
}
static NOINLINE bool store_slow(u64 va, u32 size, u64 v) {
  u64 pa;
  if (UNLIKELY(((va & (PAGE - 1)) + size) > PAGE)) {  // check both pages before writing anything
    if (!translate(va + size - 1, ACC_W, data_priv(), &pa)) { E.tval = (va + size - 1) & ~(u64)(PAGE - 1); return false; }
    for (u32 i = 0; i < size; i++) if (!store_slow(va + i, 1, v >> (8 * i))) return false;
    return true;
  }
  if (!translate(va, ACC_W, data_priv(), &pa)) return false;
  if (LIKELY(in_ram(pa, size))) {
    u32 o = (u32)(pa - RAM_BASE);
    touch_page(o / PAGE); pflags[o / PAGE] |= SC_PAGE_WMAP;
    u8 *h = ram + o;
    TlbE &e = E.wt[(va >> 12) & (TLB_N - 1)];
    e.tag = va & ~(u64)(PAGE - 1); e.add = (uptr)h - (uptr)va;
    mcpy(h, &v, size); return true;
  }
  if (va & (size - 1)) return fault(EXC_STORE_MIS, va);
  bool ok = true; dev_write(pa, size, v, &ok);
  return ok ? true : fault(EXC_STORE_ACCESS, va);
}
// Host pointer for an atomic. Atomics must be aligned and must hit RAM.
static NOINLINE u8 *amo_ptr(u64 va, u32 size, int acc) {
  if (va & (size - 1)) { fault(acc == ACC_R ? EXC_LOAD_MIS : EXC_STORE_MIS, va); return nullptr; }
  TlbE &e = (acc == ACC_R ? E.rt : E.wt)[(va >> 12) & (TLB_N - 1)];
  if (LIKELY(e.tag == (va & ~(u64)(PAGE - 1)))) return (u8 *)((uptr)va + e.add);
  u64 pa;
  if (!translate(va, acc, data_priv(), &pa)) return nullptr;
  if (!in_ram(pa, size)) { fault(acc == ACC_R ? EXC_LOAD_ACCESS : EXC_STORE_ACCESS, va); return nullptr; }
  u8 *h = ram + (pa - RAM_BASE); const u32 p = (u32)((pa - RAM_BASE) / PAGE);
  if (acc == ACC_W) { touch_page(p); pflags[p] |= SC_PAGE_WMAP; }
  e.tag = va & ~(u64)(PAGE - 1); e.add = (uptr)h - (uptr)va;
  return h;
}
