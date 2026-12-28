/** Build with emulator/build.sh wasm-random. Usage: node tests/isa/web-random.ts [count] [seed] [first case]. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core, FLAG, type CoreExports } from '../../web/src/core.ts';
import { withWriter } from '../../tools/scripts/web-writer.ts';
import { compareSlice } from './compare.ts';

const count = Number(process.argv[2] ?? 1000), seed = BigInt(process.argv[3] ?? 11), first = Number(process.argv[4] ?? 0);
assert.ok(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(first) && first >= 0 && first + count <= 2 ** 32);
const module = await WebAssembly.compile(withWriter(readFileSync('build/core/core-random.wasm')));
const opts = { ramMib: 16, width: 0, height: 0, flags: FLAG.VIRTUAL | 4 };
const hooks = { console() { }, net() { }, blk: () => -1 };
const ref = new Core(module, hooks, opts), compiled = new Core(module, hooks, opts);
compiled.compile(2);
let instructions = 0, traps = 0;
for (let n = first; n < first + count; n++) {
  for (const c of [ref, compiled]) {
    const x = c.x as CoreExports & { sc_random(seed: bigint, index: number): void };
    assert.equal(x.sc_init(opts.ramMib, 0, 0, opts.flags), 0);
    x.sc_random(seed, n);
  }
  const schedule = new Uint32Array(ref.u8.buffer, ref.x.sc_scratch(), 6).slice();
  for (const [k, step] of schedule.entries()) {
    compareSlice(ref, compiled, step >>> 1, `seed ${seed} case ${n} slice ${k}`);
    if (step & 1) { ref.x.sc_dirty_clear(); compiled.x.sc_dirty_clear(); }
  }
  instructions += ref.x.sc_counter(0); traps += ref.x.sc_counter(4);
}
const entered = compiled.x.sc_counter(9);
assert.equal(ref.x.sc_counter(9), 0);
assert.ok(entered > 0, 'no compiled entry');
console.log(`${count} programs from case ${first}, seed ${seed}: ${count * 6} slices, ${instructions} instructions, ${entered} compiled entries, ${traps} traps`);
