# ADR-001: Guest ISA is RV64GC with Sv39

Status: accepted, 2026-12-21

## Decision
The guest CPU is one RV64IMAFDC hart with M, S and U modes, Sv39 paging, Zicsr, Zifencei, Sstc and Zicboz.

## Why
| Option | Decoder and MMU cost | Linux and userspace | Verdict |
|---|---|---|---|
| RV64GC, Sv39 | Fixed 2 or 4 byte instructions. One 3-level table walk. No flags register. | Mainline kernel. Alpine ships riscv64 as an official port. | Chosen |
| RV32IMA | Smallest core. 32-bit values map to cheap Wasm i32. | No mainstream binary distribution. Every package is a source build. 64-bit time and file offsets cost extra instructions. | Rejected |
| x86 | Variable length decode, lazy flags, segmentation, x87. | Largest software library. | Rejected: several times the core size and test surface |

Wasm has native i64 operations, so a 64-bit guest costs little on a 64-bit host.

## Extensions beyond GC, and why
- **Sstc** lets the kernel program its timer with one CSR write instead of an SBI call.
- **Zicboz** lets the kernel clear a page with 64 instructions instead of 512 or more.

Both are ratified, and mainline Linux finds them through the device tree. Neither changes the userspace ABI.

## Consequences
- F and D are mandatory, because Alpine uses the lp64d ABI. Exact IEEE flags and rounding come from Berkeley SoftFloat, with a native Wasm fast path only where the result and flags are provably identical.
- One hart. Wasm threads could host more, but the desktop does not need them, and a uniprocessor kernel executes fewer instructions.
