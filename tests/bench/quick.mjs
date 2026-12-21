// Minimal core runner: boots Linux in Node and times markers. Usage: quick.mjs <core.wasm> [guest command]
import fs from 'node:fs';
const [,, wasm, cmd = ''] = process.argv, dir = new URL('../../', import.meta.url).pathname.replaceAll('%20', ' ');
const mem = new WebAssembly.Memory({ initial: 320, maximum: 10240, shared: true }); let out = '', t0, marks = {};
const mod = new WebAssembly.Module(fs.readFileSync(wasm)); const dec = new TextDecoder();
const x = new WebAssembly.Instance(mod, { env: { memory: mem }, host: { host_console_out: (p, a, n) => { if (p !== 1) out += dec.decode(new Uint8Array(mem.buffer, a, n).slice()); }, host_blk: () => -1, host_net_tx() {} } }).exports;
const RAM = 128; mem.grow(Math.max(0, Math.ceil((x.sc_heap_base() + RAM * 1048576 - mem.buffer.byteLength) / 65536)));
x.sc_init(RAM, 1024, 768, 0); const k = fs.readFileSync(dir + 'guest/out/Image'), i = fs.readFileSync(dir + 'guest/out/initramfs.cpio');
t0 = performance.now(); const H = new Uint8Array(mem.buffer); H.set(k, x.sc_ram() + 0x200000); H.set(i, x.sc_initrd_ptr(i.length));
const c = new TextEncoder().encode('quiet console=hvc0'); H.set(c, x.sc_scratch()); H.fill(0x5a, x.sc_scratch() + c.length, x.sc_scratch() + c.length + 64); x.sc_boot(i.length, c.length, 64);
const send = s => { const b = new TextEncoder().encode(s); H.set(b, x.sc_scratch()); x.sc_console_in(0, b.length); };
const until = (s, ms) => { const a = performance.now(); while (!out.includes(s)) { const n = performance.now(); if (n - a > ms) { console.log(out.slice(-1500)); throw Error('timeout waiting for ' + s); } const r = x.sc_run(300000, (n - t0) * 1000); if (r > 1) throw Error('stopped ' + r + out.slice(-800)); } return performance.now() - a; };
until('shell ready', 20000); const boot = performance.now() - t0, bi = x.sc_counter(0); until('# ', 5000); let line = `boot ${boot.toFixed(0)}ms ${(bi / 1e6).toFixed(1)}M insns ${(bi / boot / 1e3).toFixed(0)} MIPS`;
if (cmd) { out = ''; const a = x.sc_counter(0); send(cmd + '; echo DO""NE\n'); const ms = until('DONE', 60000), n = x.sc_counter(0) - a; line += ` | cmd ${ms.toFixed(0)}ms ${(n / 1e6).toFixed(0)}M ${(n / ms / 1e3).toFixed(0)} MIPS`; if (process.env.SHOW) console.log(out); }
console.log(line, `walks=${x.sc_counter(7)} blocks=${x.sc_counter(2)} traps=${x.sc_counter(4)}`);
