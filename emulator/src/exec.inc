// Instruction handlers. Included twice: once to declare, once to define (see core.cpp).
// H(name, body): `op`, `pc` (block start) and `budget` are in scope. A body ends with NEXT, GOTO, GOTO_PC or LEAVE.
#define ALU(name, expr) H(name, { X(op->rd) = (u64)(expr); NEXT; })
#define A X(op->rs1)
#define B X(op->rs2)
#define I ((i64)op->imm)
#define W32(v) ((u64)(i64)(i32)(v))
ALU(li, I) ALU(mv, A) ALU(auipc, pc + ((u64)op->off << 1) + (u64)I)
ALU(addi, A + (u64)I) ALU(slti, (i64)A < I) ALU(sltiu, A < (u64)I) ALU(xori, A ^ (u64)I) ALU(ori, A | (u64)I) ALU(andi, A & (u64)I)
ALU(slli, A << op->imm) ALU(srli, A >> op->imm) ALU(srai, (i64)A >> op->imm)
ALU(addiw, W32((u32)A + (u32)op->imm)) ALU(sextw, W32(A)) ALU(slliw, W32((u32)A << op->imm)) ALU(srliw, W32((u32)A >> op->imm)) ALU(sraiw, W32((i32)A >> op->imm))
ALU(add, A + B) ALU(sub, A - B) ALU(sll, A << (B & 63)) ALU(slt, (i64)A < (i64)B) ALU(sltu, A < B) ALU(xor_, A ^ B)
ALU(srl, A >> (B & 63)) ALU(sra, (i64)A >> (B & 63)) ALU(or_, A | B) ALU(and_, A & B)
ALU(addw, W32((u32)A + (u32)B)) ALU(subw, W32((u32)A - (u32)B)) ALU(sllw, W32((u32)A << (B & 31))) ALU(srlw, W32((u32)A >> (B & 31))) ALU(sraw, W32((i32)A >> (B & 31)))
ALU(mul, A * B) ALU(mulw, W32((u32)A * (u32)B))
ALU(mulhu, mulhu64(A, B)) ALU(mulh, mulhu64(A, B) - ((i64)A < 0 ? B : 0) - ((i64)B < 0 ? A : 0)) ALU(mulhsu, mulhu64(A, B) - ((i64)A < 0 ? B : 0))
ALU(divu, B ? A / B : ~0ull) ALU(remu, B ? A % B : A)
ALU(div, !B ? ~0ull : (A == 1ull << 63 && B == ~0ull) ? A : (u64)((i64)A / (i64)B)) ALU(rem, !B ? A : (A == 1ull << 63 && B == ~0ull) ? 0 : (u64)((i64)A % (i64)B))
ALU(divuw, (u32)B ? W32((u32)A / (u32)B) : ~0ull) ALU(remuw, (u32)B ? W32((u32)A % (u32)B) : W32(A))
ALU(divw, !(u32)B ? ~0ull : ((u32)A == 0x80000000u && (u32)B == ~0u) ? W32(A) : W32((i32)A / (i32)B)) ALU(remw, !(u32)B ? W32(A) : ((u32)A == 0x80000000u && (u32)B == ~0u) ? 0 : W32((i32)A % (i32)B))

// ---- memory ----
// The page of the first byte selects the entry. `va ^ tag` is the offset in the page when the entry is for that page, and at least 4096 when it is
// for another page or empty, so one test covers page crossing too. Compiled code has the same test (jit.blood).
#define HIT(e, T) LIKELY((va ^ (e)->tag) <= PAGE - sizeof(T))
#define LOAD(name, T, U) H(name, { const u64 va = A + (u64)I; const TlbE *e = &E.rt[(va >> 12) & (TLB_N - 1)]; \
    if (HIT(e, T)) { X(op->rd) = (u64)(U)*(const T *)((uptr)va + e->add); NEXT; } \
    if (!load_slow(va, sizeof(T))) TRAP; X(op->rd) = (u64)(U)(T)slow_val; KICK; NEXT; })
#define STORE(name, T, SRC) H(name, { const u64 va = A + (u64)I; const TlbE *e = &E.wt[(va >> 12) & (TLB_N - 1)]; \
    if (HIT(e, T)) { *(T *)((uptr)va + e->add) = (T)(SRC); NEXT; } \
    if (!store_slow(va, sizeof(T), (u64)(SRC))) TRAP; KICK; NEXT; })
LOAD(lb, i8, i64) LOAD(lh, i16, i64) LOAD(lw, i32, i64) LOAD(ld, u64, u64) LOAD(lbu, u8, u64) LOAD(lhu, u16, u64) LOAD(lwu, u32, u64)
STORE(sb, u8, B) STORE(sh, u16, B) STORE(sw, u32, B) STORE(sd, u64, B)
H(load_x0, { if (!load_slow(A + (u64)I, op->aux)) TRAP; KICK; NEXT; })
H(flw, { FPCHECK; const u64 va = A + (u64)I; const TlbE *e = &E.rt[(va >> 12) & (TLB_N - 1)]; S.fs_dirty = 1;
  if (HIT(e, u32)) { F(op->rd) = 0xffffffff00000000ull | *(const u32 *)((uptr)va + e->add); NEXT; }
  if (!load_slow(va, 4)) TRAP; F(op->rd) = 0xffffffff00000000ull | (u32)slow_val; NEXT; })
H(fld, { FPCHECK; const u64 va = A + (u64)I; const TlbE *e = &E.rt[(va >> 12) & (TLB_N - 1)]; S.fs_dirty = 1;
  if (HIT(e, u64)) { F(op->rd) = *(const u64 *)((uptr)va + e->add); NEXT; }
  if (!load_slow(va, 8)) TRAP; F(op->rd) = slow_val; NEXT; })
H(fsw, { FPCHECK; const u64 va = A + (u64)I; const TlbE *e = &E.wt[(va >> 12) & (TLB_N - 1)];
  if (HIT(e, u32)) { *(u32 *)((uptr)va + e->add) = (u32)F(op->rs2); NEXT; }
  if (!store_slow(va, 4, F(op->rs2))) TRAP; KICK; NEXT; })
H(fsd, { FPCHECK; const u64 va = A + (u64)I; const TlbE *e = &E.wt[(va >> 12) & (TLB_N - 1)];
  if (HIT(e, u64)) { *(u64 *)((uptr)va + e->add) = F(op->rs2); NEXT; }
  if (!store_slow(va, 8, F(op->rs2))) TRAP; KICK; NEXT; })
H(amo, { if (!amo_exec(op)) TRAP; NEXT; })
H(cbo_zero, { if (!cbo_zero_exec(A & ~63ull, op->aux)) TRAP; NEXT; })
H(cbo_nop, { NEXT; })

// ---- control flow ----
#define COUNT(n) { budget -= (n); if (UNLIKELY(budget <= 0)) { S.pc = pc; LEAVE; } }
#define FOLLOW { const Op *t = op->link; if (UNLIKELY(!t)) { t = link_to(op, pc); pc = S.pc; } GOTO(t); }
#define BRANCH(name, cond) H(name, { if (cond) { pc += (u64)I; COUNT(op->rd); FOLLOW; } NEXT; })
BRANCH(beq, A == B) BRANCH(bne, A != B) BRANCH(beqz, !A) BRANCH(bnez, A != 0) BRANCH(blt, (i64)A < (i64)B) BRANCH(bge, (i64)A >= (i64)B) BRANCH(bltu, A < B) BRANCH(bgeu, A >= B)
H(j, { pc += (u64)I; COUNT(op->rs2); FOLLOW; })
H(jal, { X(op->rd) = pc + 2u * op->rs1; pc += (u64)I; COUNT(op->rs2); FOLLOW; })
H(j_far, { pc += (u64)I; COUNT(op->rs2); GOTO_PC; })
H(jal_far, { X(op->rd) = pc + 2u * op->rs1; pc += (u64)I; COUNT(op->rs2); GOTO_PC; })
H(jr, { pc = (A + (u64)I) & ~1ull; COUNT(op->rs2); GOTO_PC; })
H(jalr, { const u64 t = (A + (u64)I) & ~1ull; X(op->rd) = pc + op->aux; pc = t; COUNT(op->rs2); GOTO_PC; })
H(end, { pc += (u64)I; COUNT(op->rs2); FOLLOW; })
H(end_far, { pc += (u64)I; COUNT(op->rs2); GOTO_PC; })
H(stale, { COUNT(0); GOTO_RESOLVE; })
H(leave, { S.pc = pc; LEAVE; })

// ---- system ----
H(fp, { FPCHECK; if (!fp_exec(op)) { E.cause = EXC_ILLEGAL; E.tval = (u32)op->imm; TRAP; } NEXT; })
H(csr, { E.budget = budget - op->rs2; if (!csr_exec(op)) TRAP; KICK; NEXT; })
H(csr_end, { E.budget = budget - op->rs2; if (!csr_exec(op)) TRAP; KICK; pc += op->aux; COUNT(op->rs2); GOTO_PC; })
H(illegal, { E.cause = EXC_ILLEGAL; E.tval = (u32)op->imm; TRAP; })
H(ebreak, { E.cause = EXC_BREAK; E.tval = pc + ((u64)op->off << 1); TRAP; })
H(ecall, { E.budget = budget - op->rs2;
  if (S.priv == 1 && S.hle) { sbi_call(); pc += (u64)I; budget -= op->rs2; S.pc = pc; if (E.stop) LEAVE; KICK; COUNT(0); GOTO_PC; }
  E.cause = EXC_ECALL_U + S.priv; E.tval = 0; TRAP; })
H(sret_, { if (S.priv < 1 || (S.priv == 1 && (S.mstatus & MS_TSR))) { E.cause = EXC_ILLEGAL; E.tval = op->aux; TRAP; }
  pc = do_sret(); budget -= op->rs2; if (irq_ready()) { S.pc = pc; LEAVE; } COUNT(0); GOTO_PC; })
H(mret_, { if (S.priv < 3) { E.cause = EXC_ILLEGAL; E.tval = op->aux; TRAP; }
  pc = do_mret(); budget -= op->rs2; if (irq_ready()) { S.pc = pc; LEAVE; } COUNT(0); GOTO_PC; })
H(wfi, { if (S.priv == 0 || (S.priv == 1 && (S.mstatus & MS_TW))) { E.cause = EXC_ILLEGAL; E.tval = op->aux; TRAP; }
  S.wfi = 1; S.pc = pc + (u64)I; budget -= op->rs2; LEAVE; })
H(sfence_vma, { if (S.priv == 0 || (S.priv == 1 && (S.mstatus & MS_TVM))) { E.cause = EXC_ILLEGAL; E.tval = op->aux; TRAP; }
  sfence(op->rs1 != 0, A, op->rs2 != 0, B); pc += (u64)I; COUNT(op->rd); GOTO_PC; })
#if SC_WEB_JIT
H(plain, { NEXT; })
H(head, { if (UNLIKELY(web_count(const_cast<Op *>(op), pc))) GOTO(op); NEXT; })
H(compiled, { op = web_enter(op, pc, budget); pc = S.pc; budget = web_budget; continue; })
#endif
#if SC_JIT
// ---- compiled blocks, see jit.cpp ----
H(plain, { NEXT; })
H(head, { Op *h = const_cast<Op *>(op); if (UNLIKELY(++h->aux == jit_hot)) { jit_compile(h); GOTO(op); } NEXT; })
H(native, { JEntry *e = &E.jc[(pc >> 1) & (JC_N - 1)]; if (e->pc == pc && e->op == op) e->code = op->link;
  jit.n_enter++; const Op *t_ = jit_enter(op, pc, budget); pc = J.pc; budget = (i32)J.budget; GOTO(t_); })
H(goto_pc, { GOTO_PC; })
H(jit_trap, { op = J.from; TRAP; })
H(follow, { const Op *from = J.from; u32 *site = J.site; const u64 flushes = E.n_flush; const Op *t_ = from->link; if (!t_) { t_ = link_to(from, pc); pc = S.pc; }
  if (t_->fn == OP_native && flushes == E.n_flush && from->link == t_) jit_link(site, t_);
  GOTO(t_); })
#endif
#undef ALU
#undef A
#undef B
#undef I
#undef LOAD
#undef STORE
#undef BRANCH
#undef COUNT
#undef FOLLOW
#undef HIT
