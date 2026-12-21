# ADR-006: Security model

Status: accepted, 2026-12-21

## Boundaries
1. **Guest to core.** Guest code is data to the interpreter. All guest addresses are checked.
2. **Core to page.** Wasm linear memory confines the core. Its imports are the only way out: console bytes, block requests, network frames and a clock.
3. **Page to network.** CSP limits `connect-src` to the page's own origin.

The guest is untrusted. The person or agent who controls the page is trusted. The guest is not a safe place for real credentials: anyone who holds the snapshot can read guest memory.

## Network: off by default
With networking off, the guest has **no network device**, so there is nothing to misconfigure. Opt-in `virtio-net` sends Ethernet frames over a WebSocket to a proxy that the operator runs. The proxy must enforce the domain allowlist, block private address ranges, and log connections. The browser cannot enforce guest egress policy by itself, because an allowlist in the page can only choose the proxy.

## Required headers
```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
Cross-Origin-Resource-Policy: same-origin
Content-Security-Policy: default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```
COOP and COEP enable `SharedArrayBuffer`. Without them the page shows an error that names the missing header. An operator who enables networking adds the proxy origin to `connect-src`. An operator who embeds the page relaxes `frame-ancestors`.

## Specific risks
| Risk | Control |
|---|---|
| Guest crafts virtio descriptors to reach outside RAM | One checked translation function for every descriptor. Chain length is capped at the queue size. |
| Guest output attacks the host UI | Serial output is rendered as text, never as HTML. |
| Guest output attacks an AI agent (prompt injection) | Tool results mark guest output as untrusted data. |
| Guest hangs or loops | The VM runs in a worker. Every call has a timeout, and `kill()` terminates the worker. |
| Cloned VMs share random state | The host injects fresh entropy after restore. |
| Timing side channels | `SharedArrayBuffer` gives precise timers, so do not host this on an origin that holds secrets. |
| Supply chain | Every input is pinned by SHA-256 in lock files. CI scans for secrets. |
