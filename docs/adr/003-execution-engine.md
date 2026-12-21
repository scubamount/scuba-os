# ADR-003: Decoded-block interpreter now, Wasm block compiler later

Status: accepted, 2026-12-21. The default dispatch mode was set by measurement: `switch`.

## Decision
1. Decode guest code into blocks of 16-byte ops. A block ends at a control transfer, a system instruction, a page boundary or 64 ops.
2. Write each instruction handler once. Build it two ways: tail-call threaded code and one large switch.
3. Choose the default from a real Linux boot, not from a microbenchmark.

## Why both modes
The brief assumed tail calls would win. The ADR-002 spike shows the opposite for a small loop on V8: the switch is about 1.7 times faster. `return_call_indirect` checks the table bounds and the signature on every op. A small loop also flatters a switch, because one function with 9 cases gets ideal register allocation, and a real core has more than 200 cases. Only the full workload can decide. The switch build is also the portable fallback for engines without tail calls.

## Block cache
- Blocks are keyed by guest **physical** address, so they survive context switches and are shared between processes.
- A jump cache per address space maps a virtual PC to a block.
- Branches inside one page link straight to the target block.
- A page that holds decoded code is never entered in the write TLB. The first store to it takes the slow path and drops its blocks. `fence.i` therefore costs almost nothing, which matters because Linux issues it for each new executable page.

## Interrupts and time
Each block subtracts its op count from a budget. At zero, the core returns to the host. A device that raises an interrupt sets the budget to zero, so latency is at most one block.

## Phase 4 design: compile hot blocks to Wasm
Browsers forbid native code generation, but a page may compile new Wasm modules at run time. If profiling shows the interpreter is the bottleneck:
1. Count block entries. At a threshold, collect the hot blocks of one page into a region.
2. Emit one Wasm function per region: guest registers become locals, loaded at entry and stored at exits, with the TLB fast path inlined.
3. Compile asynchronously in batches, so the VM keeps running on the interpreter.
4. Install each function in the shared table. The op at the block head becomes a call to it.
5. Page invalidation restores the interpreter op.

Costs: compile latency, module count limits, code memory that is hard to release, and a second implementation of every instruction to verify. It also needs `wasm-unsafe-eval` in the CSP, which the page already needs to load the core.

## Rejected
- **Direct interpretation without decoding**: repeats decode work for every executed instruction.
- **JIT first**: doubles the correctness surface before there is a reference to test against.

## Measured result, 2026-12-21
The first end-to-end measurement booted Linux and ran a shell workload in Node 26.15.1 on an Apple M4 Pro.

| Build | Boot to shell | Shell workload |
|---|---|---|
| `core-switch.wasm` | 112 and 124 ms | 312 to 321 MIPS |
| `core-tail.wasm` | 167 and 194 ms | 155 to 157 MIPS |

`switch` is about twice as fast in V8, so it is the default. The tail-call build stays, because other engines can differ. `boot({ dispatch: 'tail' })` selects it.
