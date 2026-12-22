# Benchmarks

Every number in the results table was measured by `tests/bench/bench.ts` with a real guest. The script writes the table. Do not edit it by hand.

```bash
npm run bench -- --write
```

## Results

A bold number is the median. The numbers in brackets are the lowest and the highest reading.

<!-- results -->
- Date: 2026-12-21. Runs for each host: 5.
- Computer: Apple M4 Pro, 48 GB, darwin 27.2.0 arm64. Load average before the run: 6.9.
- Hosts: node 26.15.1, chromium 161.0.8219.4, firefox 162.0.1, webkit 27.2.

| | `scuba` binary | Node | Chromium | Firefox | WebKit |
|---|---|---|---|---|---|
| Boot to a shell, ms | **93.0** (92.0 to 94.0) | **119** (118 to 132) | **115** (112 to 131) | **138** (133 to 155) | **122** (121 to 123) |
| Boot to the desktop, ms | **296** (294 to 317) | **381** (358 to 399) | **413** (403 to 461) | **451** (420 to 484) | **390** (372 to 445) |
| Page open to desktop, empty cache, ms | not measured | not measured | **838** (830 to 842) | **897** (890 to 964) | **961** (958 to 1013) |
| `scuba run true`, start to exit, ms | **99.7** (98.6 to 103) | not measured | not measured | not measured | not measured |
| Snapshot, ms | **9.13** (9.02 to 9.78) | **12.8** (11.2 to 13.4) | **13.8** (10.5 to 15.6) | **12.5** (12.0 to 14.0) | **18.1** (11.6 to 22.4) |
| Restore, ms | **0.94** (0.90 to 1.01) | **6.41** (3.94 to 8.42) | **1.92** (1.80 to 2.21) | **1.88** (1.76 to 3.18) | **1.98** (1.84 to 2.12) |
| Shell loop, million instructions/s | **342** (332 to 344) | **312** (302 to 314) | **315** (307 to 315) | **272** (257 to 273) | **288** (285 to 289) |
| SHA-256, million instructions/s | **1290** (1278 to 1299) | **1062** (1021 to 1139) | **1013** (988 to 1020) | **704** (667 to 705) | **1165** (1155 to 1174) |
| Pointer event to drawn frame, ms | not measured | not measured | **1.73** (0.60 to 17.8) | **8.96** (1.36 to 22.3) | **2.24** (0.58 to 18.1) |
| Key to character in the terminal, ms | not measured | not measured | **12.6** (5.64 to 23.0) | **19.4** (6.56 to 65.4) | **13.1** (4.76 to 18.4) |
| Full-screen changes, frames/s | not measured | not measured | **60.0** (59.9 to 60.0) | **89.3** (89.3 to 91.3) | **60.0** (59.3 to 60.7) |
| Memory of the largest process with a desktop, MB | **67.1** (67.0 to 67.3) | not measured | **266** (258 to 266) | **617** (576 to 619) | **271** (268 to 275) |
<!-- end -->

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

- **The page is served from the same computer.** "Page open to desktop" has no network delay. On a real network, add the time to download about 7 MB before the desktop appears. The rest loads when a program needs it.
- **Boot times** start when the machine starts and end when the shell or the window manager is ready. They include decompression.
- **Instructions per second** divide exact guest instruction counts by the guest's own run time. The `scuba` binary does not report a count, so its rate uses the count from Node for the same command.
- **Pointer event to drawn frame** starts at the input call and ends when the render worker has sent the frame to the browser. It does not include the display. Browsers ran without a window.
- **Full-screen changes** rewrites every pixel without a pause. The render worker draws at most once for each display frame, so the browser's frame rate is the ceiling.
- **Memory** is the resident size of the largest process. For browsers this includes the browser's own code and the page. For `scuba` it is the process of one machine.
- **WebKit** is the engine build from Playwright, not Safari. Safari was not measured.
- A guest instruction is not a host instruction. Do not compare these rates with a physical RISC-V computer.
