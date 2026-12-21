// Language spike: 10-instruction RV64 loop, threaded (musttail) and switch dispatch.
using u8=unsigned char; using u32=unsigned; using i32=int; using u64=unsigned long long; using i64=long long;
struct Op; using Fn=void(*)(const Op*,i32);
struct Op{Fn fn; u8 rd,rs1,rs2,k; i32 imm;};
static u64 x[32]; static u8 mem[4096]; static Op prog[16];
#define NEXT [[clang::musttail]] return op[1].fn(op+1,b)
#define H(n) static void n(const Op*op,i32 b)
H(addi){x[op->rd]=x[op->rs1]+(i64)op->imm;NEXT;} H(add){x[op->rd]=x[op->rs1]+x[op->rs2];NEXT;}
H(xor_){x[op->rd]=x[op->rs1]^x[op->rs2];NEXT;} H(slli){x[op->rd]=x[op->rs1]<<op->imm;NEXT;}
H(srli){x[op->rd]=x[op->rs1]>>op->imm;NEXT;}
H(ld){x[op->rd]=*(u64*)(mem+((u32)(x[op->rs1]+op->imm)&4095&~7u));NEXT;}
H(sd){*(u64*)(mem+((u32)(x[op->rs1]+op->imm)&4095&~7u))=x[op->rs2];NEXT;}
H(bne){ if(x[op->rs1]!=x[op->rs2]){const Op*t=op+op->imm;[[clang::musttail]] return t->fn(t,b-1);} NEXT;}
H(halt){}
static const Fn T[]={addi,add,xor_,slli,srli,ld,sd,bne,halt};
extern "C" {
[[clang::export_name("put")]] void put(i32 i,i32 k,i32 rd,i32 a,i32 c,i32 imm){prog[i]={T[k],(u8)rd,(u8)a,(u8)c,(u8)k,imm};}
[[clang::export_name("run_tail")]] double run_tail(i32 n){for(auto&r:x)r=0;x[5]=n;prog[0].fn(prog,n);return (double)(x[12]>>12);}
[[clang::export_name("run_switch")]] double run_switch(i32 n){for(auto&r:x)r=0;x[5]=n;const Op*op=prog;
 for(;;){switch(op->k){case 0:x[op->rd]=x[op->rs1]+(i64)op->imm;break;case 1:x[op->rd]=x[op->rs1]+x[op->rs2];break;
 case 2:x[op->rd]=x[op->rs1]^x[op->rs2];break;case 3:x[op->rd]=x[op->rs1]<<op->imm;break;case 4:x[op->rd]=x[op->rs1]>>op->imm;break;
 case 5:x[op->rd]=*(u64*)(mem+((u32)(x[op->rs1]+op->imm)&4095&~7u));break;case 6:*(u64*)(mem+((u32)(x[op->rs1]+op->imm)&4095&~7u))=x[op->rs2];break;
 case 7:if(x[op->rs1]!=x[op->rs2]){op+=op->imm;continue;}break;default:return (double)(x[12]>>12);}op++;}}
}
