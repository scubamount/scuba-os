# ADR-002: The core is freestanding C++23

Status: accepted, 2026-12-21

## Decision
The emulator core and device models are C++23, built by Clang for `wasm32` with `-ffreestanding -nostdlib`, no exceptions and no RTTI. The host sees a flat C ABI. The browser layer is TypeScript.

## Measurement
`emulator/spikes/lang` implements the same 10-instruction RV64 loop in each language, with two dispatch styles. Host: Apple M4 Pro, Node 26.15.1. Compilers: Clang 23.1.6, rustc 1.100.1, Zig 0.17.1. Values are the range over repeated runs. This is a toy loop: it compares languages, it does not predict guest speed.

| | Tail-call dispatch | Switch dispatch | Brotli size |
|---|---|---|---|
| C++23 | 770 to 811 MIPS | 1380 to 1396 MIPS | 586 B |
| Rust `no_std` | 688 to 705 MIPS | 1375 to 1407 MIPS | 450 B |
| Zig | 654 to 698 MIPS | 1367 to 1396 MIPS | 457 B |

## Reasoning
- **Speed and size** do not separate the languages.
- **Tail calls.** Clang guarantees them with `[[clang::musttail]]`, or fails the build. Rust needs the unstable `explicit_tail_calls` feature. Zig supports them.
- **Memory safety.** Rust is the best language here in general. In this program the hot paths index raw guest memory and a decoded-op arena, so they would be `unsafe` in Rust too. Wasm confines a core bug to its own linear memory: it cannot reach the page or the host. The remaining risk is guest-visible corruption, which the test suite targets.
- **SIMD128.** All three expose it. It helps bulk work (page scans, pixel conversion), not scalar RISC-V instructions.
- **Debugging.** The same C++ also builds as a native binary with ASan and UBSan. The ISA suite runs there first.
- **Fit.** Berkeley SoftFloat is C and links directly.
- **Stability.** The 60-line Zig spike needed two source fixes for Zig 0.17 changes.

## Consequences
- Rules that replace compiler guarantees: every guest-physical access goes through one bounds-checked function, devices never keep raw guest pointers across a run slice, and the ISA suite also runs on a build with ASan and UBSan.
