// Machine state and shared helpers. The whole core is one translation unit (core.cpp).
#pragma once
#include <stddef.h>
#include <stdint.h>
#include "../include/scuba.h"

using u8 = uint8_t; using u16 = uint16_t; using u32 = uint32_t; using u64 = uint64_t;
using i8 = int8_t; using i16 = int16_t; using i32 = int32_t; using i64 = int64_t; using uptr = uintptr_t;
#define LIKELY(x) __builtin_expect(!!(x), 1)
#define UNLIKELY(x) __builtin_expect(!!(x), 0)
#define NOINLINE __attribute__((noinline))
#define INLINE static inline __attribute__((always_inline))
#define mcpy __builtin_memcpy
#define mset __builtin_memset

// ---- guest physical map ----
constexpr u64 RAM_BASE = 0x80000000, RTC_BASE = 0x101000, CLINT_BASE = 0x2000000, PLIC_BASE = 0xC000000, VIRTIO_BASE = 0x10001000;
constexpr u32 PAGE = 4096, MAX_RAM_MIB = 512, MAX_PAGES = MAX_RAM_MIB * 256;
constexpr u32 TICK_HZ = 10000000, VIRT_IPT = 50;  // virtual clock: 50 instructions per 100 ns tick

// ---- decoded ops ----
struct Op;
#if SC_TAIL
using Fn = void (*)(const Op *, u64, i32);
#else
using Fn = u32;
#endif
struct Op {
  Fn fn;
  u8 rd, rs1, rs2;  // register byte offsets (index * 8)
  u8 off;           // instruction offset from block start, in halfwords
  i32 imm;
  union { const Op *link; u32 aux; };
};

struct TlbE { u64 tag; uptr add; };
#if SC_JIT
struct JEntry { u64 pc; const void *code; const Op *op; u64 pad; };  // `code`: what compiled code jumps to
#else
struct JEntry { u64 pc; const Op *op; };
#endif
constexpr u32 TLB_N = 256, JC_N = 1024, SLOTS = 8;
constexpr u64 JC_INVALID = 1;
constexpr u64 tlb_invalid(u32 i) { return (u64)((i ^ 2) & (TLB_N - 1)) << 12; }  // a page that entry i can never be for, so no address matches it
enum { MODE_U = 0, MODE_S = 1, MODE_SUM = 2 };
struct Space { TlbE r[3][TLB_N], w[3][TLB_N]; JEntry jc[2][JC_N]; };

// ---- virtio ----
struct VQ { u64 desc, avail, used; u32 num; u16 last; u8 ready, pad; };
struct VDev { u32 id, slot, status, isr, fsel, dfsel, qsel, gen; u64 feat, drv; VQ q[6]; };
struct Ring { u32 r, w; u8 b[65536]; };
struct BlkReq { u8 used, dev; u16 head; u32 len; u64 status_pa; u16 nseg; u16 write; sc_seg seg[130]; };
struct InEv { u16 type, code; i32 value; };

enum { INQ = 2048 };
// ---- everything a snapshot must hold: plain data only ----
struct State {
  u64 x[32], f[32];
  u64 pc;
  u64 mstatus, medeleg, mideleg, mie, mip, mtvec, mscratch, mepc, mcause, mtval, menvcfg, mcounteren, mcountinhibit;
  u64 stvec, sscratch, sepc, scause, stval, satp, stimecmp, scounteren, senvcfg;
  u64 mtimecmp, insns, insn_adj, resv;
  u64 time_base, time_insns, time_last;  // ticks at time_insns
  i64 epoch_ns;                         // wall clock at tick 0
  u32 priv, frm, fflags, wfi, fs_on, fs_dirty, msip, hle, ipt, flags, ram_mib, fb_w, fb_h, fb_off;
  // PLIC
  u32 prio[32], plic_pend, plic_level, plic_claimed, plic_en[2], plic_thr[2];
  u32 rtc_hi;
  VDev vd[6];
  u64 disk_sectors[2]; u32 disk_ro[2];
  Ring rx[2]; u8 port_open[2]; u8 ctrl_q[16][8]; u32 ctrl_n;
  InEv inq[2][INQ]; u32 inr[2], inw[2]; u32 in_sel[2];
  u32 blk_inflight;
  u32 layout;  // SC_LAYOUT of the core that wrote this
};
// Change the number when a field changes its meaning, so that an old snapshot is refused.
constexpr u32 SC_LAYOUT = 2u << 24 ^ (u32)sizeof(State);

extern State S;
#define X(r) (*(u64 *)((u8 *)S.x + (r)))
#define F(r) (*(u64 *)((u8 *)S.f + (r)))

// mstatus bits
constexpr u64 MS_SIE = 1u << 1, MS_MIE = 1u << 3, MS_SPIE = 1u << 5, MS_MPIE = 1u << 7, MS_SPP = 1u << 8, MS_MPP = 3u << 11, MS_FS = 3u << 13,
  MS_MPRV = 1u << 17, MS_SUM = 1u << 18, MS_MXR = 1u << 19, MS_TVM = 1u << 20, MS_TW = 1u << 21, MS_TSR = 1u << 22;
constexpr u64 MS_XL = (2ull << 32) | (2ull << 34), MS_SD = 1ull << 63;
constexpr u64 SSTATUS_MASK = MS_SIE | MS_SPIE | MS_SPP | MS_FS | MS_SUM | MS_MXR;
constexpr u32 IP_SSI = 1 << 1, IP_MSI = 1 << 3, IP_STI = 1 << 5, IP_MTI = 1 << 7, IP_SEI = 1 << 9, IP_MEI = 1 << 11;
enum { EXC_FETCH_ACCESS = 1, EXC_ILLEGAL = 2, EXC_BREAK = 3, EXC_LOAD_MIS = 4, EXC_LOAD_ACCESS = 5, EXC_STORE_MIS = 6, EXC_STORE_ACCESS = 7,
  EXC_ECALL_U = 8, EXC_FETCH_PAGE = 12, EXC_LOAD_PAGE = 13, EXC_STORE_PAGE = 15 };
enum { ACC_R = 0, ACC_W = 1, ACC_X = 2 };
