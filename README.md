<a href="https://scubaos.pages.dev/"><img src="docs/media/header.png" width="100%" alt="Scuba OS: A real Linux computer."></a>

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

Then open http://localhost:8080. The program is for macOS on Apple silicon or Linux on x86-64 with glibc 2.39 or later. For one command in a clean machine, use `./scuba run uname -a`. It starts a machine, runs the command and deletes the machine, in about 100 ms.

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
  <img src="docs/media/size.webp" width="100%" alt="10,629 squares, one for each kilobyte: processor 22.9 KB, page and scripts 25.0 KB, unpacker 18.8 KB, Linux 2,846 KB, desktop, tools and editor 7,717 KB. Together 10.6 MB.">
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

The page emulates a 64-bit RISC-V computer in WebAssembly. The processor, the memory unit and the devices are written in C++. As compressed WebAssembly, they are 22.9 KB. That computer starts Linux 6.18 with programs from Alpine Linux.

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

[Apache-2.0](LICENSE). The Linux guest is a collection of separate programs, and many of them are under the GPL or the LGPL. [NOTICE](NOTICE) says which parts have another license. [THIRD_PARTY.md](THIRD_PARTY.md) and [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) list them, and each release has their complete source.
