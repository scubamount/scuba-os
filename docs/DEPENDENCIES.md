# Dependencies, licenses and build matrix

Lock files are the source of truth: `guest/sources.lock`, `guest/git.lock`, `guest/apk.lock` and `tools/docker/toolchain.lock`.

## What is ours and what is reused
| Written here | Reused unmodified | Reused with changes |
|---|---|---|
| CPU, MMU, SBI, all device models, device tree writer | Linux kernel, musl, BusyBox, `st`, Xfe, X libraries, fonts | TinyX: evdev pointer driver added |
| TypeScript SDK, workers, page, MCP server | Berkeley SoftFloat | FOX and JWM: features disabled at configure time |
| Guest init scripts and `scuba-agentd` | riscv-tests | |

## Host side
| Component | License | Ships in |
|---|---|---|
| scuba-os core and web layer | Proprietary for now, see `LICENSE` | `core-*.wasm`, page |
| Berkeley SoftFloat 3 | BSD-3-Clause | `core-*.wasm` |

## Guest side
Guest images contain GPL and LGPL programs, so whoever distributes an image must also offer the matching source. The lock files, configs and patches in `guest/` identify it exactly.

| Component | License |
|---|---|
| Linux | GPL-2.0-only with syscall note |
| BusyBox | GPL-2.0-only |
| Xfe | GPL-2.0-or-later |
| FOX | LGPL-2.1-or-later |
| musl, TinyX, JWM, `st`, X libraries | MIT and MIT-style |

## Build matrix
| Output | Toolchain | Host |
|---|---|---|
| `core-tail.wasm`, `core-switch.wasm` | Clang 23, wasm-ld, Binaryen | Toolchain image |
| Native core with ASan and UBSan | Clang 23 | Toolchain image |
| Kernel, guest daemon, TinyX, FOX, JWM | Clang 23 to riscv64, Alpine 3.25 sysroot | Toolchain image |
| SDK and page | TypeScript, esbuild | Node 26 |

| Runtime | Role |
|---|---|
| Chromium | Primary, tested in CI |
| Firefox, Safari | Capability detection. Support is claimed only after a recorded test |
| Node | Build scripts and tests of the browser code path |
| Rust (`native/`) | Headless host, MCP server, static server and egress proxy for agents |
