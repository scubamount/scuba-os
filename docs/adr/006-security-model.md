# ADR-006: Security model

Status: accepted, 2026-12-21

## Boundaries
1. **Guest to core.** Guest code is data to the interpreter. All guest addresses are checked.
2. **Core to page.** Wasm linear memory confines the core. Its imports are the only way out: console bytes, block requests, network frames and a clock.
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
| Guest crafts virtio descriptors to reach outside RAM | One checked translation function for every descriptor. Chain length is capped at the queue size. |
| Guest output attacks the host UI | Serial output is rendered as text, never as HTML. |
| Guest output attacks an AI agent (prompt injection) | Tool results mark guest output as untrusted data. |
| Guest hangs or loops | The VM runs in a worker. Every call has a timeout, and `kill()` terminates the worker. |
| Cloned VMs share random state | The host injects fresh entropy after restore. |
| Timing side channels | `SharedArrayBuffer` gives precise timers, so do not host this on an origin that holds secrets. |
| Supply chain | Every input is pinned by SHA-256 in lock files. Actions in CI are pinned by commit. |
