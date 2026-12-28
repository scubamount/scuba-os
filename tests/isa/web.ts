/** Run the same bare-metal ELFs as emulator/tests/native.cpp. Requires build/isa and build/core. */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { Core, FLAG } from '../../web/src/core.ts';
import { withWriter } from '../../tools/scripts/web-writer.ts';
import { compareSlice } from './compare.ts';

const raw = readFileSync(process.env.WASM_CORE ?? 'build/core/core-switch.wasm');
const module = await WebAssembly.compile(withWriter(raw));
const skip = new Set(readFileSync('tests/isa/skip.txt', 'utf8').split('\n').map(s => s.split(/\s/)[0]));
const names = readdirSync('build/isa').filter(n => !skip.has(n) && !n.endsWith('.log')).sort();
assert.ok(names.length);
const opts = { ramMib: 32, width: 0, height: 0, flags: FLAG.VIRTUAL | 4 };
const hooks = { console() { }, net() { }, blk: () => -1 };
const base = 0x80000000;
function loadElf(c: Core, e: Buffer) {
  const u64 = (p: number) => Number(e.readBigUInt64LE(p));
  const ph = u64(32), sh = u64(40);
  c.u8.fill(0, c.ram, c.ram + c.ramBytes);
  assert.equal(c.x.sc_init(32, 0, 0, opts.flags), 0);
  new DataView(c.state.buffer, c.state.byteOffset).setBigUint64(512, e.readBigUInt64LE(24), true);
  for (let i = 0; i < e.readUInt16LE(56); i++) {
    const p = ph + i * 56, start = u64(p + 8);
    if (e.readUInt32LE(p) === 1) c.u8.set(e.subarray(start, start + u64(p + 32)), c.ram + u64(p + 24) - base);
  }
  for (let i = 0; i < e.readUInt16LE(60); i++) {
    const s = sh + i * 64;
    if (e.readUInt32LE(s + 4) !== 2) continue;
    const strings = u64(sh + e.readUInt32LE(s + 40) * 64 + 24);
    for (let p = u64(s + 24); p < u64(s + 24) + u64(s + 32); p += 24) {
      const a = strings + e.readUInt32LE(p);
      if (e.toString('ascii', a, a + 7) === 'tohost\0') return new DataView(c.u8.buffer, c.ram + u64(p + 8) - base, 8);
    }
  }
  throw Error('ELF has no tohost symbol');
}
const ref = new Core(module, hooks, opts), compiled = new Core(module, hooks, opts);
compiled.compile(1);
for (const name of names) {
  const e = readFileSync(`build/isa/${name}`);
  const mail = [loadElf(ref, e), loadElf(compiled, e)], entered = compiled.x.sc_counter(9);
  for (let i = 0; i < 4000; i++) {
    compareSlice(ref, compiled, 5000, `${name} slice ${i}`);
    if (mail.some(m => m.getBigUint64(0, true))) break;
  }
  for (const m of mail) assert.equal(m.getBigUint64(0, true), 1n, name);
  assert.ok(compiled.x.sc_counter(9) > entered, `${name}: no compiled entry`);
}
assert.equal(ref.x.sc_counter(9), 0);
console.log(`${names.length} ISA programs in both modes, ${compiled.x.sc_counter(9)} compiled entries`);

// The same code page is changed once by the host, then replaced by a snapshot without a page notification.
for (const [m, enabled] of [[module, true], [await WebAssembly.compile(raw), false]] as const) {
  const c = new Core(m, hooks, opts), { x } = c;
  c.compile(2);
  const code = new Uint32Array(c.u8.buffer, c.ram, 2), regs = new BigUint64Array(c.state.buffer, c.state.byteOffset);
  code.set([0x00108093, 0xffdff06f]); // addi x1,x1,1; j -4
  const saved = c.state.slice();
  x.sc_run(64, 0); assert.equal(regs[1], 32n); assert.equal(x.sc_counter(9) > 0, enabled);
  x.sc_touch(0); code[0] = 0x00208093;
  x.sc_run(64, 0); assert.equal(regs[1], 96n);
  c.state.set(saved); code[0] = 0x00308093; assert.equal(x.sc_state_loaded(), 0);
  x.sc_run(64, 0); assert.equal(regs[1], 96n);
}
console.log('changed code, restore, and missing writer matched');

// A page may forbid compilation at run time. The guest must not notice, and the core must stop asking.
{
  const Module = WebAssembly.Module, all = [WebAssembly.CompileError, EvalError].map(Refusal => {
    let asked = 0;
    const c = new Core(module, hooks, opts), regs = new BigUint64Array(c.state.buffer, c.state.byteOffset);
    new Uint32Array(c.u8.buffer, c.ram, 2).set([0x00108093, 0xffdff06f]);
    WebAssembly.Module = Object.assign(function() { asked++; throw new Refusal('refused'); }, { customSections: Module.customSections }) as unknown as typeof Module;
    c.compile(1);
    try { c.x.sc_run(64, 0); } finally { WebAssembly.Module = Module; }
    return [asked, regs[1], c.x.sc_counter(9)];
  });
  assert.deepEqual(all, [[1, 32n, 0], [1, 32n, 0]]);
}
console.log('a page that forbids compilation keeps the interpreter');
