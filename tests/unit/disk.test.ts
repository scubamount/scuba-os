/** The copy-on-write disk against a simple model: whole copies in memory. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { ChunkedImage, CowDisk, type DiskSnapshot, MemoryLog, rangeFetcher } from '../../web/src/disk.ts';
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

const CHUNK = 16384, plain = Uint8Array.from({ length: 4 * CHUNK }, (_, i) => (i * 31 + (i >> 8)) & 255);
const index = { format: 1 as const, size: plain.length, chunkSize: CHUNK, file: 'x', chunks: [0, 1, 2, 3].map((i): [number, string] => [CHUNK, createHash('sha256').update(plain.subarray(i * CHUNK, (i + 1) * CHUNK)).digest('hex').slice(0, 32)]) };
const image = (read: (a: number, b: number) => Promise<Uint8Array>) => new ChunkedImage(index, read, (z) => z.slice());
test('two partial writes to one block that is not loaded yet both stay', async () => {
  const d = new CowDisk({ size: plain.length, base: image(async (a, b) => { await new Promise((r) => setTimeout(r, 5)); return plain.subarray(a, b); }) }), one = new Uint8Array(512).fill(1), two = new Uint8Array(512).fill(2);
  await Promise.all([d.write(0, one), d.write(1024, two)]); const got = new Uint8Array(4096); assert.equal(d.read(0, got), true); const want = plain.slice(0, 4096); want.set(one, 0); want.set(two, 1024); assert.deepEqual(got, want);
});
test('a damaged chunk is fetched again, and never used', async () => {
  let n = 0; const good = new CowDisk({ size: plain.length, base: image(async (a, b) => { const x = plain.slice(a, b); if (n++ === 0) x[7]! ^= 1; return x; }) }), got = new Uint8Array(4096); await good.read(0, got); assert.deepEqual(got, plain.slice(0, 4096)); assert.equal(n, 2);
  const bad = new CowDisk({ size: plain.length, base: image(async (a, b) => new Uint8Array(b - a)) }); await assert.rejects(async () => bad.read(0, new Uint8Array(4096)), /hash check/);
});
test('nothing is read or written past the end of a disk', async () => { const d = new CowDisk({ size: SIZE }); await assert.rejects(async () => d.write(SIZE - 4096, new Uint8Array(8192)), /past the end/); await assert.rejects(async () => d.read(SIZE, new Uint8Array(512)), /past the end/); assert.equal(d.overlayBytes, 0); });
test('a server without Range sends the file once', async () => {
  let bodies = 0, asked = 0; const get = async () => { asked++; await new Promise((r) => setTimeout(r, 2)); return new Response(new ReadableStream({ async pull(c) { bodies++; await new Promise((r) => setTimeout(r, 5)); c.enqueue(plain.slice()); c.close(); } }, { highWaterMark: 0 }), { status: 200 }); };
  const range = rangeFetcher(get), parts = await Promise.all([0, 1, 2, 3].map((i) => range('x', i * 100, i * 100 + 50))); parts.forEach((p, i) => assert.deepEqual(p, plain.subarray(i * 100, i * 100 + 50))); await range('x', 9, 10); assert.equal(asked, 1); assert.equal(bodies, 1);
});
test('a server with Range gets one request for each read, and only the first is alone', async () => {
  const file = Uint8Array.from({ length: 100 }, (_, i) => i); let now = 0, most = 0, asked = 0;
  const read = rangeFetcher(async (_n, init) => { asked++; most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; const [, a, b] = /(\d+)-(\d+)/.exec(new Headers(init.headers).get('Range')!)!; return new Response(file.slice(Number(a), Number(b) + 1), { status: 206 }); });
  const parts = await Promise.all([0, 10, 20, 30].map((a) => read('disk', a, a + 10))); parts.forEach((p, i) => assert.deepEqual([...p], [...file.subarray(i * 10, i * 10 + 10)])); assert.equal(asked, 4); assert.equal(most, 3);
});
test('a failed first request does not block the next one', async () => {
  let n = 0; const read = rangeFetcher(async () => { if (!n++) throw new Error('offline'); return new Response(new Uint8Array(4), { status: 206 }); });
  const [a, b] = await Promise.allSettled([read('disk', 0, 4), read('disk', 4, 8)]); assert.equal(a.status, 'rejected'); assert.equal(b.status, 'fulfilled'); assert.equal((await read('disk', 0, 4)).length, 4);
});
