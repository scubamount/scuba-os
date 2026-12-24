# ADR-007: AI agents are first-class users

Status: accepted, 2026-12-21. Amended by ADR-008: the MCP server and the headless host are native.

## Context
Most sandboxes give an agent a shell, or a screen. An emulator owns the whole machine, so it can offer things a normal VM cannot: exact idleness, exact restore, and control of time.

## Decision
Agents get one set of operations in two places. In a browser tab, the TypeScript SDK exposes them. Outside a browser, the native `scuba` binary exposes them through an MCP server (ADR-008).

### Structured first, pixels second
| Need | Call | Returns |
|---|---|---|
| Run a command | `exec` | Exit code, separate stdout and stderr, duration, truncation flag, timeout flag |
| Move files | `readFile`, `writeFile` | Bytes, not terminal escapes |
| See the screen | `observe` | PNG, window list with titles and geometry, focused window, pointer position |
| Act | `click`, `drag`, `type`, `key`, `scroll` | Absolute framebuffer pixels, the same coordinates as the PNG |
| Know when to look | `waitForIdle` | Resolves when the hart is halted and the framebuffer is quiet |
| Try something risky | `snapshot`, `restore`, `fork` | Millisecond undo |

`exec` does not scrape a terminal. A guest daemon, `scuba-agentd`, speaks a framed binary protocol on its own virtio-serial port.

### Protocol
Frame: `u32 length, u8 type, u32 request id, payload`. Control payloads are NUL-separated `key=value` pairs, so the guest needs no JSON parser. Streams are raw bytes. Requests are concurrent, matched by id.

### Two clocks
- `wall`: guest time follows real time.
- `virtual`: guest time advances with executed instructions, and an idle hart jumps to its next timer. `sleep 60` returns at once. Runs are similar, but not equal bit for bit, because the arrival of disk data and host messages is not part of the clock. This is the mode for tests and unattended agents. On this clock, the MCP server counts the time limit of `exec` in real time, because the guest's own time jumps past any limit. Such a machine has no network: its clock would jump while an answer is still on its way. After a restore, and in a copy, a machine with the `wall` clock gets the present time. The `virtual` clock goes on from the time of the snapshot, so a test of a time limit gives the same result each time.

### Limits an agent can rely on
Every call to the guest has a timeout. The download of the images before a start has none. Output of `exec` is capped, with an explicit flag when it was cut. The MCP server keeps the start and the end of a long output, and a quarter of the room belongs to the errors, because the reason of a failure stands at the end. `readFile` refuses a file above 64 MiB, and anything that is not a regular file. Errors are typed (`timeout`, `exited`, `not-found` and others), so an agent can branch on them.

## Consequences
- Guest text reaches a model. The server's instructions say that it is data, not instructions (ADR-006).
- X11 is preferred over Wayland partly for its window introspection (ADR-004).
