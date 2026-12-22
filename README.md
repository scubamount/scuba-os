# scuba-os

A real Linux desktop that runs in a browser tab, as a disposable sandbox for people and AI agents.

The page emulates a 64-bit RISC-V computer in WebAssembly and boots Linux 6.18 on it, with a terminal, a text editor and a file manager. Everything runs on the client. The server only sends static files. Close the tab and the machine is gone. Its disk changes can stay in the browser's private storage until the next visit deletes them.

Agents do not need a browser. The same machine core is also in one native program, `scuba`, with an MCP server.

![The desktop](tests/golden/desktop.png)

## Use it from an AI agent

```bash
npm ci && tools/build.sh && npm run build:native
```

Then add the server to an MCP client:

```json
{ "mcpServers": { "scuba": { "command": "/path/to/scuba-os/native/target/release/scuba", "args": ["mcp"] } } }
```

The agent gets 12 tools: create, list, kill and fork machines, `exec`, read, write and list files, `snapshot`, `restore`, `screenshot`, and `act` for mouse and keyboard. A machine has no network unless you start the server with `--allow <host>`.

From a shell:

```bash
native/target/release/scuba run uname -a
```

`scuba --help` lists the other commands.

## Use it in a browser

```bash
npm run dev
```

Open http://localhost:8080. In a page of your own, use the SDK:

```js
import { launch, createScreen } from './app/scuba.js';
const vm = await launch({ mode: 'desktop' });
createScreen(document.querySelector('canvas')).attach(vm);
const { stdout, exitCode } = await vm.exec('uname -a');
const before = await vm.snapshot();
await vm.exec('rm -rf /usr');
await vm.restore(before.id);
```

The page needs the COOP and COEP headers. [docs/DEPLOY.md](docs/DEPLOY.md) has the settings.

## Build and test

You need Docker, Node 26, Rust 1.89 or later, a C++23 compiler (Clang), curl and git.

| Command | What it does |
|---|---|
| `npm ci` | Installs the build and test tools |
| `tools/build.sh` | Builds the toolchain image, core, kernel, guest images and page |
| `npm run build:native` | Builds the `scuba` program |
| `node tools/scripts/check-size.ts` | Compares every part with its size budget |
| `npm run typecheck && npm run test:unit` | Fast checks |
| `npm run test:boot` | Boots machines in Node: shell, desktop, snapshots |
| `npm run test:native` | Tests `scuba`, its OS sandbox and the MCP server with the official clients |
| `npm run test:e2e` | Drives the page in Chromium, Firefox and WebKit. Install them once: `PLAYWRIGHT_BROWSERS_PATH=build/browsers npx playwright install` |
| `docker run --rm -v "$PWD":/w scuba-os-toolchain:dev bash -c '/w/emulator/build.sh asan && /w/build/core/asan-hostile'` | Attacks the core from a hostile guest |
| `npm run bench` | Measures. Results are in [docs/BENCHMARKS.md](docs/BENCHMARKS.md) |

## Layout

| Folder | Contents |
|---|---|
| `emulator/` | The machine: CPU, MMU, devices. C++23, no dependencies except SoftFloat |
| `guest/` | Kernel configuration, patches, desktop files, guest daemon |
| `web/` | SDK, workers and page. TypeScript, no framework |
| `native/` | The `scuba` program. Rust |
| `tools/`, `tests/`, `docs/` | Build scripts, tests, design records |

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the parts work together. [docs/adr](docs/adr) has the decisions and their reasons.

## Limits

- One CPU, 32 to 512 MiB of memory, no sound, no GPU.
- The interpreter runs a few hundred million guest instructions each second. That is enough for a desktop and scripts. It is slow for compilers and large programs.
- Programs must be built for riscv64 and musl.
- Snapshots live in memory. They end with the page or the process.
- Tested: Chromium, Firefox and WebKit builds from Playwright, macOS on arm64, Linux on arm64. Safari itself was not tested.
- The guest is not a safe place for real passwords or keys. [ADR-006](docs/adr/006-security-model.md) has the security model.
- The independent security review covers the core and the web layer. It did not finish for the native host, its sandbox and the network gateway.

## License

Private, all rights reserved. See [LICENSE](LICENSE) and [THIRD_PARTY.md](THIRD_PARTY.md).
