# ADR-009: Compile hot blocks on arm64

Status: proposed, 2026-12-27. Extends [ADR-003](003-execution-engine.md) and [ADR-008](008-native-host.md).

## Decision

Keep the C++ interpreter. In a native arm64 build with Blood 0.0.23, the first op of a block counts visits. At visit 24, the compiler in `emulator/blood` writes arm64 words into a checked buffer. The C++ core copies those words into a 64 MiB code arena. The first op now enters that code. The executable needs no Blood installation at run time.

`--no-jit` or `SCUBA_JIT=0` keeps the interpreter. A build without Blood or on a different architecture also uses the interpreter. A missing tool and a failed build are different: a missing tool gives a build warning on arm64. A compiler error stops the build. If the host refuses the initial mapping the machine interprets instead. A trap in the compiler stops the machine process.

## What compiled blocks may do

- The guest PC is a register, not a host pointer. Direct links stay within a mapped page. An indirect jump checks the full guest PC in the current address space's jump table. A miss returns to the interpreter.
- The first byte selects a translation entry. A host load or store is allowed only if `(address ^ tag) <= 4096 - width`. The tag is the page base. An empty tag names a page that cannot select its slot. A mismatch, device or crossing uses the checked slow path. Atomic operations stay in the core.
- On a call that uses guest registers the generated code writes them all to the machine state and reloads them afterwards. On a fault it returns the decoded op to the trap handler. The handler uses the original cause, address, block PC and instruction offset. It does not repeat an access that may already have changed memory or a device.
- Each taken branch debits the guest instruction count. An empty budget returns to the host, including in a self-loop. Devices may shorten the budget. The host still schedules timer interrupts.
- A store to a code page invalidates the page's blocks. The old entry points jump to the interpreter, including from already linked calls. A restore clears the code cache. Snapshots contain guest data, never native pointers or code.

## Host boundary

The child reserves code memory before it gives up its rights. On Apple silicon it uses `MAP_JIT` and switches the current thread between writing and executing. On other arm64 hosts it changes the mapping with `mprotect`. Each patch flushes the instruction cache. The compiler runs inside the machine process. The parent does not execute generated code. The OS sandbox is unchanged. The code generator adds to the code that must be trusted. These tests are not a security audit.

A macOS release that is signed with the hardened runtime needs the entitlement `com.apple.security.cs.allow-jit`. Without it the mapping fails and the machine interprets.

Compiled code keeps a guest register in x29, the frame pointer. A profiler or a crash report therefore cannot follow the stack through a compiled block. We measured the other choice: with that register in memory, SHA-256 took 3% longer and the shell loop took the same time.

## How to compare

Run `tools/scripts/test-jit.sh 20 11` on arm64 with Clang and Blood. It runs the directed cases and a timed differential test. When `build/isa` exists it also runs the official ISA binaries, checks that generated code ran and fails on a mismatch. Build the guest as usual. Then, from `build/`:

```sh
for n in 0 1 24; do
  SCUBA_JIT=$n jit/lockstep Image initramfs.cpio shell 'uname -m; echo ready' 1 > shell.$n
  SCUBA_JIT=$n jit/lockstep Image initramfs.cpio desktop 'sleep 2; sync' 1 root.erofs data.ext4 > desk.$n
done
for name in shell desk; do cmp "$name.0" "$name.1" && cmp "$name.0" "$name.24"; done
```

Here `SCUBA_JIT` sets the visit threshold for the test program. The last numeric argument sets the sampling interval. Use 1 for proof, 0 for timing. Hashing 128 MiB after every slice costs much more than the emulation. Standard output compares counts, the CPU, devices, RAM, dirty maps and host output. Standard error reports timings and internal cache statistics.
