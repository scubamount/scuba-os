<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/media/hero-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/hero-still.webp">
  <source media="(max-width: 600px)" srcset="docs/media/hero-phone.webp">
  <img src="docs/media/hero.webp" width="100%" alt="A real Linux computer, in a tab. The computer comes apart into its screen, Linux, processor, memory and disk, and goes together again. The whole computer is 10.6 MB, starts a desktop in 422 ms, and undoes a mistake in 2.0 ms.">
</picture>

# scuba-os

A Linux desktop that runs inside a browser tab. It has a terminal, a text editor and a file manager, and no server runs it. Close the tab and the computer stops.

**[Try it now](https://scubaos.pages.dev/)**, or open [only the computer](https://scubaos.pages.dev/computer/).

The same computer is one program for your terminal, and an MCP server for your AI agent. Use it to try a command, test a script, or give an agent a machine that it can break.

```bash
curl -fsSL https://github.com/scubamount/scuba-os/releases/latest/download/scuba-$(uname -s)-$(uname -m).tar.gz | tar xz
```

```bash
./scuba serve
```

Then open http://localhost:8080. The program is one file, for macOS on Apple silicon or Linux on x86-64 with glibc 2.39 or later. For one command in a clean machine, use `./scuba run uname -a`. It starts a machine, runs the command and deletes the machine, in about 100 ms.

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

This is Claude Code with a real request. The calls, the pictures and the times are from the recording.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/media/agent-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/agent-still.webp">
  <source media="(max-width: 600px)" srcset="docs/media/agent-phone.webp">
  <img src="docs/media/agent.webp" width="100%" alt="The request: with only the mouse and the keyboard, write a shopping list in the text editor and save it. Six calls follow: create a machine, look at the screen, three times use the mouse and the keyboard, and check the file with a command. The answer: the list is saved, and a command shows that the file is right.">
</picture>

**One call copies a running machine.** An agent can try two fixes from the same moment and keep the better one. Here it made a slow script faster:

<picture>
  <source media="(max-width: 600px)" srcset="docs/media/copies-phone.webp">
  <img src="docs/media/copies.webp" width="100%" alt="The script as it was takes 7.52 seconds. After a snapshot there are two copies. The first copy uses awk, takes 0.06 seconds, and is kept. The second copy uses sort, takes 0.40 seconds, and is deleted.">
</picture>

A machine has no network until you name a host with `--allow <host>`. [The guide for agents](docs/MCP.md) has the tools, the setup and the limits, and [every call of five sessions](docs/agent-sessions.md) is there to read.

## What it is good for

| Use | How |
|---|---|
| Let an agent run commands, edit files and test scripts away from your real computer | [A session](docs/MCP.md#test-a-script) |
| Break things on purpose, then go back | [A session](docs/MCP.md#break-things-on-purpose) |
| See what an install script changes before you run it | [A session](docs/MCP.md#look-inside-an-installer) |
| Try two fixes from one snapshot | [A session](docs/MCP.md#compare-two-fixes) |
| Test a program with windows, while your own desktop stays as it is | [A session](docs/MCP.md#test-a-program-with-windows) |
| Repeat a test from the same start: 100 trials in 1.2 s | [How](docs/MCP.md#repeat-a-test-from-the-same-start) |
| Skip the waiting: a script that sleeps for an hour, done in 31 ms | [How](docs/MCP.md#skip-the-waiting) |
| Do one job in a new machine: ten at once in 0.15 s | [`scuba run`](docs/MCP.md#do-one-job-then-throw-it-away) |
| Test a RISC-V build without the hardware | [How](docs/MCP.md#try-a-risc-v-build) |
| Put a working Linux in a demo, a lesson or a manual | [The code](#put-it-in-your-page) |

## Delete everything, then undo it

A snapshot holds the memory and the disk. This is `rm -rf /*` on the live computer, at true speed.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/media/undo-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/undo-still.webp">
  <source media="(max-width: 600px)" srcset="docs/media/undo-phone.webp">
  <img src="docs/media/undo.webp" width="100%" alt="Break it. Put it back. A click deletes the whole system, and the terminal cannot find ls. Another click brings back the memory and the disk in about 3 ms.">
</picture>

## From nothing to a desktop

Each bar takes as long as the start that it shows. The light part is Linux up to its shell. The rest is the desktop.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (max-width: 600px)" srcset="docs/media/speed-phone-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/speed-still.webp">
  <source media="(max-width: 600px)" srcset="docs/media/speed-phone.webp">
  <img src="docs/media/speed.webp" width="100%" alt="Time to a desktop. The scuba program: 300 ms. WebKit: 388 ms. Chromium: 422 ms. Firefox: 452 ms.">
</picture>

Middle of three runs on an Apple M4 Pro, with the files already there. Other computers give other numbers. A first visit also downloads about 7 MB. [Every result, with its range and its method](docs/BENCHMARKS.md).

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
  <img src="docs/media/size.webp" width="100%" alt="10,622 squares, one for each kilobyte: processor 22.9 KB, page and scripts 24.4 KB, unpacker 18.8 KB, Linux 2,846 KB, desktop, tools and editor 7,710 KB. Together 10.6 MB.">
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

It is good for tutorials, demos, bug reports and tests that need a clean Linux. The page needs two HTTP headers, COOP and COEP. [docs/DEPLOY.md](docs/DEPLOY.md) has the settings for each host.

## Know before you use it

- **Do not make `scuba` the only wall between hostile code and a computer that matters.** The independent security review covers the core and the web layer. It did not finish for the native program, its sandbox and the network gateway. [The security model](docs/adr/006-security-model.md) has the details.
- **It is not fast at heavy work.** It has one emulated processor core and 32 to 512 MiB of memory, with no sound and no GPU. That is enough for a desktop, scripts and tests. Compilers and large programs are slow.
- **Programs must be built for riscv64 and musl.**
- **Snapshots live in memory.** They end with the page or the program.
- **Not tested:** Safari itself, and the on-screen keyboard of a phone. The tests run in the Chromium, Firefox and WebKit builds of Playwright, on macOS on arm64, and on Linux on x86-64 and arm64.

## How it works

The page emulates a 64-bit RISC-V computer in WebAssembly. The processor, the memory unit and the devices are 22.9 KB of C++. That computer starts Linux 6.18 with programs from Alpine Linux.

| To learn about | Read |
|---|---|
| How to give it to an agent | [docs/MCP.md](docs/MCP.md) |
| The parts, and how they work together | [ARCHITECTURE.md](ARCHITECTURE.md) |
| The decisions, and their reasons | [docs/adr](docs/adr) |
| How to build, test and change it | [CONTRIBUTING.md](CONTRIBUTING.md) |
| How to put it on a web host | [docs/DEPLOY.md](docs/DEPLOY.md) |
| How to report a vulnerability | [SECURITY.md](SECURITY.md) |

## License

[Apache-2.0](LICENSE). The Linux guest is a collection of separate programs, and many of them are under the GPL or the LGPL. [NOTICE](NOTICE) says which parts have another license. [THIRD_PARTY.md](THIRD_PARTY.md) and [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md) list them, and each release has their complete source.
