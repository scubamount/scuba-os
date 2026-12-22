# ADR-008: A native Rust binary serves agents and servers

Status: accepted, 2026-12-21. Amends ADR-007: the MCP server and the headless host are native, not Node programs.

## Context
An agent host should not need Node. A browser still needs WebAssembly and a thin TypeScript layer, because the DOM, OPFS and workers have no native interface.

## Decision
`native/` builds one Rust binary, `scuba`. It links the same C++ core, compiled to machine code. It has these parts:

| Command | Purpose |
|---|---|
| `scuba mcp` | MCP server on stdio |
| `scuba run <command>` | Boot, run one command, exit with its code |
| `scuba shell` | Interactive console |
| `scuba serve` | Static server for the web page, with the required headers. With `--allow`, also the network endpoint `/net` for browser guests |
| `scuba vm` | One machine. Internal: the other commands start it |

The guest images can be embedded, so the result is one file.

## What native code gives up, and the answer
In a browser, a memory-safety bug in the core stays inside the Wasm linear memory. Native code has no such wall: the same bug could run code on the host. Two measures replace the wall:

1. **One process per machine.** `scuba vm` holds the core and nothing else. The parent never parses guest memory. `kill` ends the process, so it works on a hung guest.
2. **The process gives up its rights before the guest runs.** It opens its images first. Then it enters an OS sandbox: Seatbelt on macOS, a seccomp allowlist of system calls on Linux. Landlock adds nothing here, because the allowlist has no call that opens a file. After that it cannot open files, use the network or start programs. If the sandbox cannot be applied, the machine does not start, unless the operator passes `--no-os-sandbox`.

Guest networking keeps this property. The parent owns the sockets and the allowlist, and passes Ethernet frames over a pipe.

## Alternatives
- **Embed a Wasm runtime** and run the existing `core.wasm`. This keeps the Wasm wall, but adds a large JIT dependency, which also needs trust, and costs speed. It stays the fallback if the core proves hard to keep safe.
- **Rewrite the core in Rust.** ADR-002 measured no speed gain, and the hot paths would be `unsafe`.
- **Node only.** Rejected by the owner.

## Consequences
- Host logic (disks, snapshots, agent protocol) exists twice: TypeScript for the browser, Rust for native. The guest protocol and image format are the contract. Both hosts must pass the same guest behavior tests.
- The TypeScript SDK still runs in Node, but only as the test harness for the browser code path.
