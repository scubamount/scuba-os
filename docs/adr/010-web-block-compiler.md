# ADR-010: Compile hot blocks to WebAssembly in the page

Status: proposed, 2026-12-28. Carries out phase 4 of [ADR-003](003-execution-engine.md). [ADR-009](009-block-compiler.md) is the arm64 counterpart.

## Decision

The interpreter stays, as the reference and for rare instructions. When a machine has started, `core-switch.wasm` drops its decoded blocks. From then on each new user-mode block starts with an op that counts visits. At visit 3,000 the core collects the path that the guest has been taking, up to 128 ops. A writer in Blood (`emulator/webjit`, 20 KB) turns that path into a WebAssembly module with one function. `web/src/webjit.ts` puts the function in the core's table, and the counting op now calls it.

The writer travels in a custom section of the core file, so there is no extra request. `emulator/webjit/writer.wasm` is committed, and only a change to it needs Blood: `tools/scripts/build-web-writer.sh`. The tail-call core has no compiler. A core without the section, or a page that forbids compilation at run time, keeps interpreting.

## Rules for compiled code

- Guest registers are locals from entry to exit. One epilogue writes the changed ones and the PC back. Compiled code calls nothing, so nobody can read the old values in between.
- A load or store goes ahead only if `(address ^ tag) <= 4096 - width` for its translation entry, as in the interpreter. Otherwise the function returns before the access and the interpreter runs that op. It owns every fault, device and page crossing.
- Each taken branch pays its instruction count. If the budget would run out, the interpreter takes that branch.
- Links inside a page are direct. A jump to another page first compares the PC, the entry in the jump table and whether the target is stale.
- A write to a code page makes its blocks stale. A restore drops all of them. A table slot is reused, so old functions do not pile up. There are at most 4,096.
- Kernel blocks have no counter. Counting them would slow every boot.

## What the measurements decided

| Choice | Result |
|---|---|
| When to begin | Counting and compiling during the start of the desktop cost 1 to 3% of it in WebKit. The start is now interpreted |
| Interpreter during startup | Keep visit counting out of the dispatch loop. Mix the page number into the jump cache index. A desktop start went from 71,046 blocks decoded to 66,102 and from 648,404 page walks to 629,659 |
| Linking a branch | Instead of searching the entire block list twice, record the last block in each group of eight ops and walk back at most seven. The index takes 192 KiB |
| Visits before compiling | 3,000, 4,500 and 6,000 gave the shell loop in Chromium the same gain within noise. At 8,000 it lost a tenth |
| Smallest path worth compiling | A minimum of 8, 16 or 32 ops did not help. There is none |
| Registers in locals to the exit, not stored after every op | SHA-256 went from about 3.6 to 6 times as fast |
| The call to compiled code outside the interpreter loop | Inside, it made the interpreter 5 to 7% slower even with the compiler off |

## How to compare

`node tests/isa/web.ts` runs the ISA programs with the compiler off and from the first visit. It also changes code, restores a machine and forbids compilation. Build `emulator/build.sh wasm-random` in the toolchain image for `node tests/isa/web-random.ts 3355 11`. This uses the native random program generator, seed 11, and compiles on the second visit. To repeat just case 500, run `node tests/isa/web-random.ts 1 11 500`. Both tests compare the CPU, devices, RAM, dirty maps and return reason after every slice.

`node tests/bench/measure-web.ts lockstep` runs Linux with a virtual clock and compares hashes of that state and the host traffic after every slice. It runs the interpreter, then the compiler after startup, from the first instruction, and with a threshold of two visits.

Replace `lockstep` with `node`, `chromium`, `firefox` or `webkit` for seven alternating pairs. Set `WASM_BASE` to the earlier interpreter to compare different builds. Without it both paths use the same core. Times include only calls to `sc_run`, with the disk images in memory. After the timed runs the browser forbids new WebAssembly modules and repeats the shell loop. Its output and final state must still match.
