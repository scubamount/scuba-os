# scuba-os

**A real Linux desktop in a browser tab. The whole computer is 10.6 MB. On an Apple M4 Pro, its desktop starts in less than half a second.**

![The computer comes apart into its five parts: screen, Linux, processor, memory and disk. Then it goes together again, and it never stopped.](docs/media/apart.gif)

The page emulates a 64-bit RISC-V computer in WebAssembly and starts Linux 6.18 on it, with a terminal, a text editor and a file manager. No server runs it: the web host only sends files. Close the tab and the machine stops. What it wrote to its disk can stay in the browser's storage until your next visit deletes it.

AI agents use the same machine without a browser. One native program, `scuba`, is also an MCP server.

## The numbers

| | `scuba` program | Chromium | Firefox | WebKit |
|---|---|---|---|---|
| Start Linux, to a shell | 94 ms | 107 ms | 135 ms | 123 ms |
| Start the desktop | 300 ms | 422 ms | 452 ms | 388 ms |
| Take a snapshot of the machine | 9.2 ms | 10 ms | 11 ms | 16 ms |
| Go back to a snapshot | 0.96 ms | 2.0 ms | 1.8 ms | 1.8 ms |
| Key press to letter on the screen | not measured | 12 ms | 16 ms | 12 ms |

Middle of three runs on an Apple M4 Pro. [docs/BENCHMARKS.md](docs/BENCHMARKS.md) has every result with its range, and says how each one was measured. Other computers give other numbers. The times begin when the files are there: a first visit also downloads about 7 MB before the desktop appears.

![Bar chart of the time to a desktop. The scuba program: 300 ms. WebKit: 388 ms. Chromium: 422 ms. Firefox: 452 ms.](docs/media/speed.png)

And the size. Each square is one kilobyte of the compressed download.

![10,622 squares, one for each kilobyte: processor 22.9 KB, page and scripts 24.2 KB, unpacker 18.8 KB, Linux 2,846 KB, desktop, tools and editor 7,710 KB. Together 10.6 MB.](docs/media/size.png)

## What you can do with it

**Break things, then undo them.** A snapshot holds the memory and the disk. This is `rm -rf /*` on the live machine, at true speed:

![The command rm -rf /* deletes the system. The terminal cannot find ls. One click restores the machine in 4.1 ms.](docs/media/undo.gif)

**Give an agent a computer of its own.** It runs commands, looks at the screen, clicks, types, and goes back when something goes wrong. A machine has no network until you name the hosts that it can reach. This is a recorded session, with its real answers and times:

![Eight MCP calls from an agent: create a machine, write a file, run it, take a snapshot, open a terminal, delete the system, restore, and check the files.](docs/media/agent.gif)

**Run one command in a clean machine.** `scuba run` starts a machine, runs the command, gives you its output and exit code, and deletes the machine. The start and the end together take about 100 ms.

**Put a computer in your page.** The SDK is one import. Good for tutorials, demos, bug reports and tests that need a clean Linux.

## Start

### Get the program

```bash
curl -fsSL https://github.com/scubamount/scuba-os/releases/latest/download/scuba-$(uname -s)-$(uname -m).tar.gz | tar xz
```

It is one file for macOS on arm64, or Linux on x86-64 with glibc 2.39 or later, with the guest and the page inside. While this repository is private, use `gh release download -R scubamount/scuba-os -p "scuba-$(uname -s)-*"` and unpack the file.

```bash
./scuba run uname -a
```

```bash
./scuba serve
```

The second command serves the desktop at http://localhost:8080. `./scuba --help` lists the rest.

### Give it to an agent

For Claude Code:

```bash
claude mcp add scuba -- "$PWD/scuba" mcp
```

For any other MCP client:

```json
{ "mcpServers": { "scuba": { "command": "/path/to/scuba", "args": ["mcp"] } } }
```

The agent gets 12 tools: create, list, kill and fork machines, `exec`, read, write and list files, `snapshot`, `restore`, `screenshot`, and `act` for mouse and keyboard. To open the network for some hosts, add `--allow <host>`.

### Use it in your page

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
| `npm run dev` | Serves the page at http://localhost:8080 |
| `npm run site && npm run site:serve` | Builds the website in `site/` and serves it |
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
| `site/` | The website, with a live machine on it |
| `native/` | The `scuba` program. Rust |
| `tools/`, `tests/`, `docs/` | Build scripts, tests, design records |

[ARCHITECTURE.md](ARCHITECTURE.md) explains how the parts work together. [docs/adr](docs/adr) has the decisions and their reasons.

## Limits

- One CPU, 32 to 512 MiB of memory, no sound, no GPU.
- The interpreter runs a few hundred million guest instructions each second. That is enough for a desktop and scripts. It is slow for compilers and large programs.
- Programs must be built for riscv64 and musl.
- Snapshots live in memory. They end with the page or the process.
- Tested: Chromium, Firefox and WebKit builds from Playwright, macOS on arm64, Linux on x86-64 and arm64. Safari itself was not tested.
- The guest is not a safe place for real passwords or keys. [ADR-006](docs/adr/006-security-model.md) has the security model.
- The independent security review covers the core and the web layer. It did not finish for the native host, its sandbox and the network gateway.

## License

Private, all rights reserved. See [LICENSE](LICENSE), [THIRD_PARTY.md](THIRD_PARTY.md) and [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md). The guest image contains GPL and LGPL programs. Each release has their complete source.
