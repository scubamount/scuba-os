// F and D. SoftFloat is the reference. Native Wasm arithmetic is used only when the result and flags are provably the same.
extern "C" {
#include "softfloat_platform.h"
#include "softfloat.h"
}
INLINE u32 ub32(u64 v) { return (v >> 32) == 0xffffffffu ? (u32)v : 0x7fc00000u; }  // NaN-unbox
INLINE u64 bx(u32 v) { return 0xffffffff00000000ull | v; }
INLINE double d_(u64 v) { return __builtin_bit_cast(double, v); }
INLINE float s_(u32 v) { return __builtin_bit_cast(float, v); }
INLINE u64 du(double v) { return __builtin_bit_cast(u64, v); }
INLINE u32 su(float v) { return __builtin_bit_cast(u32, v); }
INLINE bool fin(double v) { return __builtin_fabs(v) <= 0x1.fffffffffffffp+1023; }
INLINE bool fin(float v) { return __builtin_fabsf(v) <= 0x1.fffffep+127f; }
INLINE bool nrm(double v) { double a = __builtin_fabs(v); return a > 0x1p-1022 && a <= 0x1.fffffffffffffp+1023; }
INLINE bool nrm(float v) { float a = __builtin_fabsf(v); return a > 0x1p-126f && a <= 0x1.fffffep+127f; }
static u64 fclass(bool sign, u32 exp, u64 man, u32 emax, u64 qbit) {
  if (exp == emax) return man ? (man & qbit ? 1 << 9 : 1 << 8) : sign ? 1 : 1 << 7;
  if (!exp) return man ? (sign ? 1 << 2 : 1 << 5) : sign ? 1 << 3 : 1 << 4;
  return sign ? 1 << 1 : 1 << 6;
}
static NOINLINE bool fp_exec(const Op *op) {
  const u32 in = (u32)op->imm, opc = in & 0x7f, fmt = in >> 25 & 3, f3 = in >> 12 & 7, r2 = in >> 20 & 31, f5 = in >> 27;
  if (fmt > 1) return false;
  const u64 a = F(op->rs1), b = F(op->rs2); u64 &fd = F(op->rd);
  u32 rm = f3; const bool arith = opc != 0x53 || f5 < 4 || f5 == 8 || f5 == 11 || f5 == 24 || f5 == 26;
  if (arith) { if (rm == 7) rm = S.frm; if (rm > 4) return false; softfloat_roundingMode = (uint_fast8_t)rm; }
  softfloat_exceptionFlags = (uint_fast8_t)S.fflags;
  const bool fast = rm == 0 && (S.fflags & 1);  // round to nearest and NX already sticky
  bool to_x = false; u64 xr = 0;
  if (opc != 0x53) {  // fused multiply-add
    const u64 c = F((in >> 27) * 8); const bool np = opc == 0x4b || opc == 0x4f, nc = opc == 0x47 || opc == 0x4f;
    if (fmt) { float64_t r = f64_mulAdd({a ^ (np ? 1ull << 63 : 0)}, {b}, {c ^ (nc ? 1ull << 63 : 0)}); fd = r.v; }
    else { float32_t r = f32_mulAdd({ub32(a) ^ (np ? 1u << 31 : 0)}, {ub32(b)}, {ub32(c) ^ (nc ? 1u << 31 : 0)}); fd = bx(r.v); }
    goto done;
  }
  switch (f5) {
    case 0: case 1: case 2: case 3:
      if (fmt) {
        if (fast && fin(d_(a)) && fin(d_(b))) { double r = f5 == 0 ? d_(a) + d_(b) : f5 == 1 ? d_(a) - d_(b) : f5 == 2 ? d_(a) * d_(b) : d_(a) / d_(b); if (nrm(r)) { fd = du(r); break; } }
        float64_t x{a}, y{b}; fd = (f5 == 0 ? f64_add(x, y) : f5 == 1 ? f64_sub(x, y) : f5 == 2 ? f64_mul(x, y) : f64_div(x, y)).v;
      } else {
        u32 p = ub32(a), q = ub32(b);
        if (fast && fin(s_(p)) && fin(s_(q))) { float r = f5 == 0 ? s_(p) + s_(q) : f5 == 1 ? s_(p) - s_(q) : f5 == 2 ? s_(p) * s_(q) : s_(p) / s_(q); if (nrm(r)) { fd = bx(su(r)); break; } }
        float32_t x{p}, y{q}; fd = bx((f5 == 0 ? f32_add(x, y) : f5 == 1 ? f32_sub(x, y) : f5 == 2 ? f32_mul(x, y) : f32_div(x, y)).v);
      } break;
    case 11: if (r2) return false;
      if (fmt) { if (fast && nrm(d_(a)) && d_(a) > 0) fd = du(__builtin_sqrt(d_(a))); else fd = f64_sqrt({a}).v; }
      else { u32 p = ub32(a); if (fast && nrm(s_(p)) && s_(p) > 0) fd = bx(su(__builtin_sqrtf(s_(p)))); else fd = bx(f32_sqrt({p}).v); } break;
    case 4: if (f3 > 2) return false;
      if (fmt) { u64 sg = f3 == 0 ? b : f3 == 1 ? ~b : a ^ b; fd = (a & ~(1ull << 63)) | (sg & 1ull << 63); }
      else { u32 p = ub32(a), q = ub32(b), sg = f3 == 0 ? q : f3 == 1 ? ~q : p ^ q; fd = bx((p & 0x7fffffff) | (sg & 0x80000000)); } break;
    case 5: if (f3 > 1) return false;
      if (fmt) {
        bool na = (a << 1) > 0xffe0000000000000ull, nb = (b << 1) > 0xffe0000000000000ull;
        if (f64_isSignalingNaN({a}) || f64_isSignalingNaN({b})) softfloat_exceptionFlags |= 16;
        bool lt = !na && !nb && (f64_lt_quiet({a}, {b}) || (d_(a) == d_(b) && (a >> 63)));
        fd = na && nb ? 0x7ff8000000000000ull : nb || (!na && lt == (f3 == 0)) ? a : b;
      } else {
        u32 p = ub32(a), q = ub32(b); bool na = (p << 1) > 0xff000000u, nb = (q << 1) > 0xff000000u;
        if (f32_isSignalingNaN({p}) || f32_isSignalingNaN({q})) softfloat_exceptionFlags |= 16;
        bool lt = !na && !nb && (f32_lt_quiet({p}, {q}) || (s_(p) == s_(q) && (p >> 31)));
        fd = bx(na && nb ? 0x7fc00000u : nb || (!na && lt == (f3 == 0)) ? p : q);
      } break;
    case 8: if (fmt == 0) { if (r2 != 1) return false; fd = bx(f64_to_f32({a}).v); } else { if (r2 != 0) return false; fd = f32_to_f64({ub32(a)}).v; } break;
    case 20: to_x = true; if (f3 > 2) return false;
      if (fmt) xr = f3 == 2 ? f64_eq({a}, {b}) : f3 == 1 ? f64_lt({a}, {b}) : f64_le({a}, {b});
      else { float32_t p{ub32(a)}, q{ub32(b)}; xr = f3 == 2 ? f32_eq(p, q) : f3 == 1 ? f32_lt(p, q) : f32_le(p, q); } break;
    case 24: to_x = true; {  // to integer: W, WU, L, LU. SoftFloat's RISC-V tables saturate as the ISA requires.
      const uint_fast8_t m = (uint_fast8_t)rm;
      if (fmt) { float64_t p{a}; switch (r2) { case 0: xr = (u64)(i64)(i32)f64_to_i32(p, m, true); break; case 1: xr = (u64)(i64)(i32)f64_to_ui32(p, m, true); break; case 2: xr = (u64)f64_to_i64(p, m, true); break; case 3: xr = f64_to_ui64(p, m, true); break; default: return false; } }
      else { float32_t p{ub32(a)}; switch (r2) { case 0: xr = (u64)(i64)(i32)f32_to_i32(p, m, true); break; case 1: xr = (u64)(i64)(i32)f32_to_ui32(p, m, true); break; case 2: xr = (u64)f32_to_i64(p, m, true); break; case 3: xr = f32_to_ui64(p, m, true); break; default: return false; } }
      break; }
    case 26: { const u64 v = X(op->rs1);
      if (fmt) { switch (r2) { case 0: fd = i32_to_f64((i32)v).v; break; case 1: fd = ui32_to_f64((u32)v).v; break; case 2: fd = i64_to_f64((i64)v).v; break; case 3: fd = ui64_to_f64(v).v; break; default: return false; } }
      else { switch (r2) { case 0: fd = bx(i32_to_f32((i32)v).v); break; case 1: fd = bx(ui32_to_f32((u32)v).v); break; case 2: fd = bx(i64_to_f32((i64)v).v); break; case 3: fd = bx(ui64_to_f32(v).v); break; default: return false; } }
      break; }
    case 28: to_x = true; if (r2) return false;
      if (f3 == 0) xr = fmt ? a : (u64)(i64)(i32)a;
      else if (f3 == 1) { if (fmt) xr = fclass(a >> 63, a >> 52 & 2047, a & 0xfffffffffffffull, 2047, 1ull << 51); else { u32 p = ub32(a); xr = fclass(p >> 31, p >> 23 & 255, p & 0x7fffff, 255, 1u << 22); } }
      else return false; break;
    case 30: if (r2 || f3) return false; fd = fmt ? X(op->rs1) : bx((u32)X(op->rs1)); break;
    default: return false;
  }
done:
  S.fflags = softfloat_exceptionFlags; S.fs_dirty = 1;
  if (to_x && op->rd) X(op->rd) = xr;
  return true;
}
