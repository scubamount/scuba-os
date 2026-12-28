# Benchmarks

Every number in the results table was measured by `tests/bench/bench.ts` with a real guest. The script writes the table. Do not edit it by hand.

```bash
npm run bench -- --write
```

## Results

A bold number is the median. The numbers in brackets are the lowest and the highest reading.

<!-- results -->
- Date: 2026-12-21. Runs for each host: 3.
- Computer: Apple M4 Pro, 48 GB, darwin 27.2.0 arm64. Load average before the run: 18.5.
- Hosts: node 26.15.1, chromium 161.0.8219.4, firefox 162.0.1, webkit 27.2.

| | `scuba` binary | Node | Chromium | Firefox | WebKit |
|---|---|---|---|---|---|
| Boot to a shell, ms | **94.0** (92.0 to 96.0) | **117** (116 to 117) | **107** (103 to 111) | **135** (131 to 135) | **123** (123 to 125) |
| Boot to the desktop, ms | **300** (295 to 305) | **398** (361 to 410) | **422** (408 to 423) | **452** (448 to 464) | **388** (377 to 389) |
| Page open to desktop, empty cache, ms | not measured | not measured | **827** (825 to 864) | **887** (887 to 959) | **961** (954 to 1016) |
| `scuba run true`, start to exit, ms | **101** (99.5 to 101) | not measured | not measured | not measured | not measured |
| Snapshot, ms | **9.21** (8.85 to 9.42) | **10.6** (10.2 to 10.8) | **10.4** (9.96 to 10.6) | **10.6** (10.1 to 11.6) | **15.5** (15.2 to 20.4) |
| Restore, ms | **0.96** (0.96 to 1.02) | **3.95** (3.92 to 7.82) | **1.97** (1.86 to 1.97) | **1.82** (1.70 to 1.84) | **1.80** (1.78 to 2.00) |
| Shell loop, million instructions/s | **342** (340 to 344) | **304** (304 to 310) | **316** (315 to 318) | **276** (276 to 278) | **292** (290 to 292) |
| SHA-256, million instructions/s | **1338** (1321 to 1339) | **1050** (1010 to 1056) | **1000** (1000 to 1001) | **705** (703 to 706) | **1181** (1176 to 1181) |
| Pointer event to drawn frame, ms | not measured | not measured | **0.73** (0.57 to 17.4) | **6.82** (1.04 to 21.9) | **2.34** (0.66 to 17.5) |
| Key to character in the terminal, ms | not measured | not measured | **12.4** (5.13 to 19.8) | **15.6** (6.78 to 35.7) | **11.9** (5.34 to 17.4) |
| Full-screen changes, frames/s | not measured | not measured | **60.0** (59.9 to 60.0) | **92.0** (90.7 to 93.3) | **60.0** (60.0 to 60.0) |
| Memory of the largest process with a desktop, MB | **67.4** (67.4 to 68.3) | not measured | **266** (261 to 266) | **609** (577 to 620) | **268** (266 to 268) |
<!-- end -->

## Native arm64 comparison, 2026-12-27

These are separate from the generated table above. Each time starts at process launch and ends at exit. The comparison used `76fa14c` and the build with the Blood block compiler. One warm-up each, then seven pairs in alternating order. The guest output, standard error and exit status had to match. Apple M4 Pro, macOS 27.3, Blood 0.0.23, load 8.3 to 9.2.

| `scuba run` workload | Interpreter, median ms | With compiler, median ms |
|---|---:|---:|
| `true` | 107.8 | 79.0 |
| `--desktop true` | 353.8 | 227.4 |
| Count to 12,000 in a shell loop and print the count | 778.9 | 132.3 |
| `head -c 2097152 /dev/zero \| sha256sum` | 325.5 | 125.5 |

The [lockstep test](adr/009-block-compiler.md) checks the core separately. It fixes the guest clock, seed and slice size. The whole-command comparison uses the normal wall clock.

## Against the budgets

| Budget | Limit | How it is checked |
|---|---|---|
| Core Wasm, compressed | 500 KB, target 250 KB | `tools/scripts/check-size.ts`. The gate is the target |
| Kernel and initramfs, compressed | 15 MB | `tools/scripts/check-size.ts` |
| Whole desktop, compressed | 40 MB | `tools/scripts/check-size.ts` |
| Boot to a shell | 2 s | `tests/boot/shell.test.ts` |
| Boot to the desktop | 6 s | `tests/boot/desktop.test.ts` |
| Restore a snapshot | 200 ms | `tests/boot/snapshot.test.ts` |
| Guest memory | 128 MiB default, 512 MiB maximum | Checked by the core |

## How to read the table

- **The page is served from the same computer.** "Page open to desktop" has no network delay. On a real network, add the time to download the files. A host that answers `Range` requests sends about 7 MB before the desktop appears, and the rest when a program needs it. Other hosts send all 10.6 MB first. The public page, https://scubaos.pages.dev/, is on such a host.
- **Boot times** start when the machine starts and end when the shell or the window manager is ready. They include decompression.
- **Instructions per second** divide exact guest instruction counts by the guest's own run time. The `scuba` binary does not report a count, so its rate uses the count from Node for the same command.
- **Pointer event to drawn frame** starts at the input call and ends when the render worker has sent the frame to the browser. It does not include the display. Browsers ran without a window.
- **Full-screen changes** rewrites every pixel without a pause. The render worker draws at most once for each display frame, so the browser's frame rate is the ceiling.
- **Memory** is the resident size of the largest process. For browsers this includes the browser's own code and the page. For `scuba` it is the process of one machine.
- **WebKit** is the engine build from Playwright, not Safari. Safari was not measured.
- A guest instruction is not a host instruction. Do not compare these rates with a physical RISC-V computer.
