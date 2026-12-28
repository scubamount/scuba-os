# Dependencies, licenses and build matrix

Lock files are the source of truth: `guest/sources.lock`, `guest/git.lock`, `guest/apk.lock`, `package-lock.json`, `native/Cargo.lock` and `tools/docker/toolchain.lock`.

`guest/images.lock` records the SHA-256 of each guest image. `tools/scripts/guest-lock.sh` compares a build with it. On 2026-12-21 a build in an empty volume gave the same bytes for the kernel, the initramfs, both disks and the guest daemon. A build of the desktop programs and both disks on x86-64 gave the same bytes as the build on arm64.

**Known limit.** Alpine deletes a package from its server when a newer version replaces it. `guest/apk.lock` then still detects a wrong file, but the download fails. Keep `build/dl` to be safe. The toolchain image has the same limit: its base is pinned by digest, its packages are not. `tools/build.sh` warns when they differ from `toolchain.lock`.

## What is ours and what is reused
| Written here | Reused unmodified | Reused with changes |
|---|---|---|
| CPU, MMU, SBI, all device models, device tree writer | musl, BusyBox, `st`, Xfe, X libraries, fonts | Linux: one line, a larger input buffer |
| TypeScript SDK, workers, page | Berkeley SoftFloat, Zstandard | TinyX: evdev input driver added, two patches |
| `scuba`: native host, MCP server, network gateway | Rust crates, see `THIRD_PARTY.md` | JWM: three patches. FOX and JWM: features turned off at configure time |
| Guest init scripts and `scuba-agentd` | riscv-tests | |

## Host side
| Component | License | Ships in |
|---|---|---|
| scuba-os core and web layer | Apache-2.0, see [NOTICE](../NOTICE) for exceptions | `core-*.wasm`, page |
| Berkeley SoftFloat 3 | BSD-3-Clause | `core-*.wasm`, `scuba` |
| Zstandard 1.5.7 | BSD-3-Clause | `zstd-*.wasm`, `scuba` |
| Rust crates | Permissive, listed in `THIRD_PARTY.md` | `scuba` |
| Host Grotesk, Martian Mono (fonts) | OFL-1.1 | The website, with their license in `assets/fonts-license.txt` |
| Distance functions of Inigo Quilez | MIT | The earlier `site/brand/diver.js`, with the license in `site/brand/THIRD-PARTY.txt`. The current website does not load it. |

Used only to build and test: TypeScript, esbuild, Playwright (Apache-2.0 and MIT) and the two official MCP clients (MIT).

## Guest side
Guest images contain GPL and LGPL programs, so whoever distributes an image must also offer the matching source. Each release has it as `scuba-os-<version>-source.tar`. `node tools/scripts/source-bundle.ts` makes that file, and [guest/NOTICES.txt](../guest/NOTICES.txt) with every license text.

[guest/packages.lock](../guest/packages.lock) lists the Alpine packages that have files in the image, each with the exact commit of its recipe. `tools/scripts/guest-packages.sh` makes the list from the content of the image.

| Component | License |
|---|---|
| Linux | GPL-2.0-only with syscall note |
| BusyBox | GPL-2.0-only |
| Xfe | GPL-2.0-only |
| xclip | GPL-2.0-or-later |
| FOX, libintl | LGPL-2.1-or-later |
| libstdc++, libgcc | GPL-3.0-or-later with the GCC runtime exception upstream. Alpine's package says GPL-2.0-or-later and LGPL-2.1-or-later |
| Liberation fonts | OFL-1.1 |
| FreeType | FTL or GPL-2.0-or-later |
| TinyX | GPL-3.0-only for the changes of its present maintainers, MIT for the original code |
| musl, libXfont, JWM, `st`, X libraries, fontconfig, expat, Brotli | MIT and MIT-style |
| libpng, zlib, bzip2, libbsd, libmd, libuuid | Their own permissive licenses |

## Build matrix
| Output | Toolchain | Host |
|---|---|---|
| `core-tail.wasm`, `core-switch.wasm` | Clang 23, wasm-ld, Binaryen | Toolchain image |
| Native core with ASan and UBSan | Clang 23 | Toolchain image |
| `zstd.wasm` | Clang 23, wasm-ld | Toolchain image |
| Kernel, guest daemon, TinyX, FOX, JWM | Clang 23 to riscv64, Alpine 3.25 sysroot | Toolchain image |
| SDK and page | TypeScript, esbuild | Node 26 |
| Website | TypeScript, esbuild | Node 26. Its pictures: `scuba`, `cwebp` and Chromium |
| `scuba` | Rust 1.89 or later and Clang | macOS arm64, Linux |

| Runtime | Role |
|---|---|
| Chromium | Primary, tested |
| Firefox, WebKit | Tested with the Playwright builds. Safari itself was not tested |
| Node | Build scripts and tests of the browser code path |
| `scuba` | Headless host, MCP server, static server and network gateway |
