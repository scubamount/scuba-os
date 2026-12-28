<a href="https://scubaos.pages.dev/"><img src="docs/media/header.png" width="100%" alt="Scuba OS: A real Linux computer. A monitor shows a desktop with a terminal and a text editor."></a>
# scuba-os

Give your agent a Linux computer with 12 MCP tools, a terminal, a text editor and a file manager.

**[Try two fixes from the same snapshot](docs/MCP.md#compare-two-fixes).** Run the first fix, restore guest memory and disk in milliseconds, then try the other. A snapshot cannot undo external changes, such as a message already sent.

[Try it in your browser](https://scubaos.pages.dev/) or [open just the computer](https://scubaos.pages.dev/computer/).

<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/media/hero-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/hero-still.webp">
  <source media="(max-width: 600px)" srcset="docs/media/hero-phone.webp">
  <img src="docs/media/hero.webp" width="100%" alt="A real Linux computer, for your agent. The computer comes apart into its screen, Linux, processor, memory and disk, and goes together again. The whole computer is 10.6 MB, starts a desktop in 422 ms, and undoes a mistake in 2.0 ms.">
</picture>

It runs in a browser tab with no server, or as one file on your computer:

```bash
curl -fsSL https://github.com/scubamount/scuba-os/releases/latest/download/scuba-$(uname -s)-$(uname -m).tar.gz | tar xz
```

```bash
./scuba serve
```

Then open http://localhost:8080. The program is for macOS on Apple silicon or Linux on x86-64 with glibc 2.39 or later. For one command in a clean machine, use `./scuba run uname -a`. It starts a machine, runs the command and deletes the machine.

## Give your agent a computer that it can break

`scuba` is an MCP server with 12 tools. An agent makes a machine, runs commands, clicks, types, looks at the screen, and goes back when something goes wrong.

```bash
claude mcp add scuba -- "$PWD/scuba" mcp
```

<details>
<summary>Other MCP clients</summary>

```json
{ "mcpServers": { "scuba": { "command": "/path/to/scuba", "args": ["mcp"] } } }
```

</details>

This is Claude Code with a real request. The steps, the pictures and the times are from the recording.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/media/agent-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/agent-still.webp">
  <source media="(max-width: 600px)" srcset="docs/media/agent-phone.webp">
  <img src="docs/media/agent.webp" width="100%" alt="The request: with only the mouse and the keyboard, write a shopping list in the text editor and save it. Five steps follow: start a desktop, open the text editor with a click, type milk, bread and eggs, save the file, and check it with a command. The answer: the list is saved, and a command shows that the file is right.">
</picture>

**One call copies a running machine.** An agent can try two fixes from the same moment and keep the better one. Here it made a slow script faster:

<picture>
  <source media="(max-width: 600px)" srcset="docs/media/copies-phone.webp">
  <img src="docs/media/copies.webp" width="100%" alt="The slow script drops the repeated lines of a list and takes 7.5 seconds. Two copies of the computer try two ideas. The first copy remembers each line, takes 0.06 seconds, and is kept. The second copy sorts the list, takes 0.40 seconds, and is deleted.">
</picture>

A machine has no network until you name a host with `--allow <host>`. [The guide for agents](docs/MCP.md) has the tools, the setup and the limits, and [every call of six sessions](docs/agent-sessions.md) is there to read.

## What it is good for

| Use | How |
|---|---|
| Let an agent run commands, edit files and test scripts away from your real computer | [A session](docs/MCP.md#test-a-script) |
| Break things on purpose, then go back | [A session](docs/MCP.md#break-things-on-purpose) |
| Keep a bug as it happened, and fix it in a copy | [A session](docs/MCP.md#keep-a-bug-as-it-happened) |
| See what an install script changes before you run it | [A session](docs/MCP.md#look-inside-an-installer) |
| Try two fixes from one snapshot | [A session](docs/MCP.md#compare-two-fixes) |
| Let scripts compete, round after round, until nothing gets faster | [Every round](docs/experiments.md#hill-climb) |
| Test a program with windows, while your own desktop stays as it is | [A session](docs/MCP.md#test-a-program-with-windows) |
| Score agents, or repeat a test, from the same start: 100 trials in 1.2 s | [Three agents](docs/experiments.md#same-job-same-start) |
| Skip the waiting: a script that sleeps for an hour is done in 31 ms | [How](docs/MCP.md#skip-the-waiting) |
| Do one job in a new machine: ten at once in 0.15 s | [`scuba run`](docs/MCP.md#do-one-job-then-throw-it-away) |
| Test a RISC-V build without the hardware | [How](docs/MCP.md#try-a-risc-v-build) |
| Put a working Linux in a demo, a lesson or a manual | [The code](#put-it-in-your-page) |

## Delete everything, then undo it

The recording shows a snapshot restore at actual speed after `rm -rf /*` inside the Linux guest.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/media/undo-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/undo-still.webp">
  <source media="(max-width: 600px)" srcset="docs/media/undo-phone.webp">
  <img src="docs/media/undo.webp" width="100%" alt="Break it. Put it back. A click deletes the whole system, and the terminal cannot find ls. Another click brings back the memory and the disk in about 2 ms.">
</picture>

## From nothing to a desktop

Each bar takes its real time. White: the command line is ready. Gray: the desktop is open.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/media/speed-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/speed-still.webp">
  <source media="(max-width: 600px)" srcset="docs/media/speed-phone.webp">
  <img src="docs/media/speed.webp" width="100%" alt="Time to a desktop. On your computer, without a browser: 300 ms. In WebKit: 388 ms. In Chromium: 422 ms. In Firefox: 452 ms.">
</picture>

Middle of three runs on an Apple M4 Pro, with the files already there. Other computers give other numbers. A first visit to the public page also downloads all 10.6 MB. On a web host that answers `Range` requests, it is about 7 MB. [Every result, with its range and its method](docs/BENCHMARKS.md).

| | `scuba` program | Chromium | Firefox | WebKit |
|---|---|---|---|---|
| Start Linux, to a shell | 94 ms | 107 ms | 135 ms | 123 ms |
| Start the desktop | 300 ms | 422 ms | 452 ms | 388 ms |
| Take a snapshot of the machine | 9.2 ms | 10 ms | 11 ms | 16 ms |
| Go back to a snapshot | 0.96 ms | 2.0 ms | 1.8 ms | 1.8 ms |
| Key press to letter on the screen | not measured | 12 ms | 16 ms | 12 ms |

## The whole computer is 10.6 MB

<picture>
  <source media="(max-width: 600px)" srcset="docs/media/size-phone.webp">
  <img src="docs/media/size.webp" width="100%" alt="10,635 squares, one for each kilobyte: processor 27.3 KB, page and scripts 26.1 KB, unpacker 18.8 KB, Linux 2,846 KB, desktop, tools and editor 7,717 KB. Together 10.6 MB.">
</picture>

## Put it in your page

```js
import { launch, createScreen } from './app/scuba.js';

const vm = await launch({ mode: 'desktop' });
createScreen(document.querySelector('canvas')).attach(vm);

const before = await vm.snapshot();
await vm.exec('rm -rf /usr');
await vm.restore(before.id);
```

It is good for tutorials, demos, bug reports and tests that need a clean Linux. With the option `onLoaded`, `launch` gets all files first and then waits for you, so the start has no download in it. The page needs two HTTP headers, COOP and COEP. [docs/DEPLOY.md](docs/DEPLOY.md) has the settings for each host.

## Limits

- **Security:** do not rely on `scuba` alone to contain hostile code. The independent review covers the core and the web layer. For the native program, its sandbox and the network gateway, it is not finished. [The security model](docs/adr/006-security-model.md) has the details.
- **Speed:** one emulated processor core, and 32 to 512 MiB of memory. That is right for a desktop, scripts and tests. Use your own computer for compilers and large programs.
- **Programs:** built for riscv64, static or with musl.
- **Snapshots:** they live in memory, and end with the page or the program.
- **Tested on:** macOS on arm64, Linux on x86-64, and the Chromium, Firefox and WebKit builds of Playwright. Safari itself and phone keyboards are not in the tests.

## The emulator

The page emulates a 64-bit RISC-V computer in WebAssembly. The processor, the memory unit and the devices are written in C++. With the [block compiler](emulator/webjit) written in Blood, the compressed core is 27.3 KB. That computer starts Linux 6.18 with programs from Alpine Linux.

### Native arm64 builds

With [Blood](emulator/blood) 0.0.23 on `PATH`, `npm run build:native` also builds a compiler for frequently executed RISC-V blocks. Run `native/target/release/scuba run 'uname -m'`. Compare with `scuba run --no-jit 'uname -m'` or set `SCUBA_JIT=0`. The executable needs no Blood tools to run.

Blood writes arm64 code. The interpreter, memory checks and devices stay in C++. The host stays in Rust. Other CPU architectures use the interpreter. [How to compare the two paths](docs/adr/009-block-compiler.md).

In a browser, a second compiler in Blood turns such blocks into WebAssembly. It is part of the page, so there is nothing to install. [How it works](docs/adr/010-web-block-compiler.md).

### Start a command from a prepared shell

**Cold boot is the default.** The optional prepared machine copies a running Linux kernel. Every copy shares the kernel’s early history and any secrets it created before the copy. Fresh random bytes cannot change that. Use `scuba run --cold true` for a new kernel.

On our Mac, `scuba run true` took 27.07 ms with a prepared machine and 73.37 ms with `--cold`. These are launch-to-exit medians from 30 alternating pairs after warm-up, not desktop or browser times.

To try it, build `dist/` and run `npm run build:prepared`. This also needs Clang with RISC-V support, LLD (or stable Rust through rustup), `cpio` and `curl`. On macOS use Homebrew LLVM, not Apple Clang. The script uses the two Alpine packages pinned in `guest/apk.lock` for musl headers and Linux headers. It downloads them if they are missing.

The resulting `native/target/release/scuba` includes about 14 MB of memory from a clean boot. It stops with only a small startup program running, before any shell, agent or user command. It never saves a user's machine. On every `scuba run`, the host sends the time, 32 fresh random bytes and a separate machine ID. The guest checks that Linux accepted the randomness, reseeded its generator and set the clock. It then replaces the startup program with a fresh init and starts the agent and shell. If startup fails, the host discards the copy and boots Linux before sending files, input or a command.

The copies share the initial random pool, uptime history and any TCP sequence secret already in use. No external network is attached. Linux creates the boot ID on its first read, after reseeding. Init, the agent and the command get new address layouts and new inputs for their stack guards. The shell image has no SSH host keys. Its hostname is always `scuba`. The prepared shell gets a new `/etc/machine-id`; the ordinary shell has no such file.

Use `scuba run --cold true` or `SCUBA_PREPARED=0 scuba run true` when those differences matter. A desktop, networking, a virtual clock, nondefault memory, `--dist`, `shell` and `mcp` always boot normally. Run `node tests/native/starts.ts 200` to compare prepared and cold starts. The test checks the start mode, clock, random samples, IDs and process layouts. It checks for TCP traffic before the first command, not the kernel's private keys.

## Documentation

| To learn about | Read |
|---|---|
| How to give it to an agent | [docs/MCP.md](docs/MCP.md) |
| A hill climb and a comparison of agents, with every step | [docs/experiments.md](docs/experiments.md) |
| The parts, and how they work together | [ARCHITECTURE.md](ARCHITECTURE.md) |
| The decisions, and their reasons | [docs/adr](docs/adr) |
| How to build, test and change it | [CONTRIBUTING.md](CONTRIBUTING.md) |
| How to put it on a web host | [docs/DEPLOY.md](docs/DEPLOY.md) |
| How to report a vulnerability | [SECURITY.md](SECURITY.md) |

## License

The code is open under the [Apache License 2.0](LICENSE).
The Scuba Labs name, signs, pictures, films and design are not part of that license.

The Linux guest is a collection of separate programs, and many of them are under the GPL or the LGPL. [NOTICE](NOTICE) says which parts have another license. [THIRD_PARTY.md](THIRD_PARTY.md) and [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) list them, and each release has their complete source.
