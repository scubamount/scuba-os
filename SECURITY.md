# Security

## Report a problem

Use **Report a vulnerability** on the Security tab of this repository. It opens a private report. Do not open a public issue for a vulnerability.

Say which part is affected (core, page, `scuba`, guest image), and give the steps or a small program that shows the problem. There is no reward program.

## What counts

The guest is untrusted. These are vulnerabilities:

- Guest code reads or changes something outside its machine: the page, the host process, files, other machines.
- Guest code reaches a network host that nobody allowed.
- A web page that the user did not choose controls a local `scuba serve`.
- A crafted snapshot, image or MCP message does one of these things.

These are not:

- Guest code takes control of its own guest. Every program there runs as root.
- A guest uses all of its own memory or processor time.
- The person or agent who controls the page or the MCP client does something with their own machine.

## What was checked

An independent review covers the emulator core and the web layer. It did not finish for the native host, its sandbox and the network gateway. Until that is done, do not make `scuba` the only wall between hostile code and a computer that matters. [ADR-006](docs/adr/006-security-model.md) has the full security model.

## Versions

Only the latest release gets fixes.
