/** The copy-on-write disk against a simple model: whole copies in memory. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CowDisk, type DiskSnapshot, MemoryLog } from '../../web/src/disk.ts';
class Counting extends MemoryLog { slots = 0; override append(b: Uint8Array): number { this.slots++; return super.append(b); } }
const BLOCKS = 40, SIZE = BLOCKS * 4096; let seed = 7; const rnd = (n: number) => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) % n;

test('writes, snapshots, restores and deletes agree with full copies', () => {
  const log = new Counting(), d = new CowDisk({ size: SIZE, log }), snaps: Array<{ s: DiskSnapshot; copy: Uint8Array }> = []; let model = new Uint8Array(SIZE);
  for (let i = 0; i < 20_000; i++) {
    const op = rnd(10);
    if (op < 7) { const partial = rnd(3) === 0, off = partial ? rnd(SIZE - 600) : rnd(BLOCKS - 3) * 4096, b = new Uint8Array(partial ? 512 : (1 + rnd(3)) * 4096).fill(rnd(256)); assert.equal(d.write(off, b), true); model.set(b, off); }
    else if (op === 7 && snaps.length < 5) snaps.push({ s: d.snapshot(), copy: model.slice() });
    else if (op === 8 && snaps.length) { const x = snaps[rnd(snaps.length)]!; d.restore(x.s); model = x.copy.slice(); }
    else if (op === 9 && snaps.length > 2) d.release(snaps.splice(rnd(snaps.length), 1)[0]!.s);
    if (i % 50 === 0) { const got = new Uint8Array(SIZE); assert.equal(d.read(0, got), true); assert.deepEqual(got, model); for (const x of snaps) { const full = new Uint8Array(SIZE); for (const [b, data] of d.dump(x.s)) full.set(data, b * 4096); assert.deepEqual(full, x.copy); } }
  }
  assert.ok(log.slots <= BLOCKS * 7, `the log stays small: ${log.slots} slots for ${BLOCKS} blocks and at most 5 snapshots`);
});
