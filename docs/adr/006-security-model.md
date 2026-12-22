# ADR-006: Security model

Status: accepted, 2026-12-21

## Boundaries
1. **Guest to core.** Guest code is data to the interpreter. All guest addresses are checked.
2. **Core to page.** Wasm linear memory confines the core. Its imports are the only way out: console bytes, block requests and network frames.
3. **Page to network.** CSP limits `connect-src` to the page's own origin.

The guest is untrusted. The person or agent who controls the page is trusted. The guest is not a safe place for real credentials: anyone who holds the snapshot can read guest memory.

## Network: off by default
With networking off, the guest has **no network device**, so there is nothing to misconfigure. Opt-in `virtio-net` sends Ethernet frames to a small gateway outside the machine. For the native host, the gateway is the parent process. For the page, it is the `/net` endpoint of `scuba serve`, over a WebSocket. The browser cannot enforce guest egress policy by itself, because an allowlist in the page can only choose the gateway.

The gateway holds the allowlist. It answers DNS only for allowed names, and gives each name an address that has no meaning outside the machine. A connection therefore always goes to a name that was checked. It blocks private and local addresses unless a rule names that exact host and port. It logs what it blocks. `/net` accepts only the page that the same server sent, on localhost, or an origin that the operator lists. It has no login: [DEPLOY.md](../DEPLOY.md) says what that means on a public address.

## Required headers
```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Resource-Policy: same-origin
Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: camera=(), microphone=(), geolocation=(), clipboard-read=(self), clipboard-write=(self), fullscreen=(self)
```
COOP and COEP enable `SharedArrayBuffer`. Without them the page shows an error that names the missing header. An operator who puts `/net` on another origin adds that origin to `connect-src`. An operator who embeds the page relaxes `frame-ancestors`.

## Specific risks
| Risk | Control |
|---|---|
| Guest crafts virtio descriptors to reach outside RAM | One checked translation function for every descriptor. Chain length is capped at the queue size. Disk requests are checked against the disk size without overflow. |
| Guest floods the host with output | A run stops after about 1 MiB of output. `exec` and `readFile` have size limits. |
| Damaged or hostile snapshot | The core checks every field that it later uses as an index, a size or a pointer. |
| Guest output attacks the host UI | Serial output is rendered as text, never as HTML. |
| Guest output attacks an AI agent (prompt injection) | The MCP server's instructions tell the model that guest output is data. Single results carry no label, so the agent's own rules must also cover it. |
| Guest hangs or loops | The VM runs in a worker. Calls to the guest have a timeout, and `kill()` terminates the worker. |
| Cloned VMs share random state | The host injects fresh entropy after restore. |
| Timing side channels | `SharedArrayBuffer` gives precise timers, so do not host this on an origin that holds secrets. |
| Supply chain | Sources and guest packages are pinned by SHA-256. npm and Cargo use lock files. The packages inside the toolchain image are not pinned, only its base: the build warns when they change, and `guest/images.lock` shows whether the result changed. |
| Data left on the computer | The overlay file can stay until the next visit, see ADR-005. |

## Reviews and tests
- `emulator/tests/hostile.cpp` attacks the devices, the page tables and the snapshot loader. It runs with AddressSanitizer and UndefinedBehaviorSanitizer, and has guard pages around guest memory.
- On 2026-12-21 the core and the web layer had a second, independent review. It found no way for a guest to write outside its memory. Its findings are fixed, with a regression test for most of them.
- The same review of the native host, its OS sandbox and the network gateway **did not finish**. They have tests, but no second reviewer has approved them. Do not use `scuba` with hostile guests, or `/net` on a public address, before that review.
