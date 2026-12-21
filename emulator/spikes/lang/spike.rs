#![no_std]
#![no_main]
#![feature(explicit_tail_calls)]
#![allow(incomplete_features, static_mut_refs)]
#[panic_handler] fn p(_:&core::panic::PanicInfo)->!{core::arch::wasm32::unreachable()}
type F=unsafe fn(*const Op,i32);
#[derive(Clone,Copy)] #[repr(C)] struct Op{f:F,rd:u8,a:u8,b:u8,k:u8,imm:i32}
static mut X:[u64;32]=[0;32]; #[repr(align(8))] struct M([u8;4096]); static mut MEM:M=M([0;4096]);
static mut P:[Op;16]=[Op{f:halt,rd:0,a:0,b:0,k:8,imm:0};16];
macro_rules! x{($i:expr)=>{*(core::ptr::addr_of_mut!(X) as *mut u64).add($i as usize)}}
macro_rules! m{($o:expr)=>{*((core::ptr::addr_of_mut!(MEM) as *mut u8).add((x!((*$o).a).wrapping_add((*$o).imm as i64 as u64) as u32 &4095&!7) as usize) as *mut u64)}}
macro_rules! h{($n:ident,$o:ident,$e:expr)=>{unsafe fn $n($o:*const Op,b:i32){$e;let n=$o.add(1);become ((*n).f)(n,b)}}}
h!(addi,o,x!((*o).rd)=x!((*o).a).wrapping_add((*o).imm as i64 as u64)); h!(add,o,x!((*o).rd)=x!((*o).a).wrapping_add(x!((*o).b)));
h!(xor,o,x!((*o).rd)=x!((*o).a)^x!((*o).b)); h!(slli,o,x!((*o).rd)=x!((*o).a).wrapping_shl((*o).imm as u32));
h!(srli,o,x!((*o).rd)=x!((*o).a).wrapping_shr((*o).imm as u32)); h!(ld,o,x!((*o).rd)=m!(o)); h!(sd,o,m!(o)=x!((*o).b));
unsafe fn bne(o:*const Op,b:i32){ if x!((*o).a)!=x!((*o).b){let t=o.offset((*o).imm as isize);become ((*t).f)(t,b-1)} let n=o.add(1);become ((*n).f)(n,b)}
unsafe fn halt(_:*const Op,_:i32){}
static T:[F;9]=[addi,add,xor,slli,srli,ld,sd,bne,halt];
#[no_mangle] pub unsafe extern "C" fn put(i:i32,k:i32,rd:i32,a:i32,b:i32,imm:i32){*(core::ptr::addr_of_mut!(P) as *mut Op).add(i as usize)=Op{f:*T.get_unchecked(k as usize),rd:rd as u8,a:a as u8,b:b as u8,k:k as u8,imm}}
#[no_mangle] pub unsafe extern "C" fn run_tail(n:i32)->f64{X=[0;32];x!(5)=n as u64;let p=core::ptr::addr_of!(P) as *const Op;((*p).f)(p,n);(x!(12)>>12) as f64}
#[no_mangle] pub unsafe extern "C" fn run_switch(n:i32)->f64{X=[0;32];x!(5)=n as u64;let mut o=core::ptr::addr_of!(P) as *const Op;
 loop{match (*o).k{0=>x!((*o).rd)=x!((*o).a).wrapping_add((*o).imm as i64 as u64),1=>x!((*o).rd)=x!((*o).a).wrapping_add(x!((*o).b)),
 2=>x!((*o).rd)=x!((*o).a)^x!((*o).b),3=>x!((*o).rd)=x!((*o).a).wrapping_shl((*o).imm as u32),4=>x!((*o).rd)=x!((*o).a).wrapping_shr((*o).imm as u32),
 5=>x!((*o).rd)=m!(o),6=>m!(o)=x!((*o).b),7=>if x!((*o).a)!=x!((*o).b){o=o.offset((*o).imm as isize);continue},_=>return (x!(12)>>12) as f64}o=o.add(1);}}
