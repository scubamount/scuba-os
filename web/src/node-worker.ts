/** Node worker entry: one machine, files from a local directory. */
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { type Assets, Machine } from './machine.ts';
import { serve } from './sandbox.ts';
const dir = (workerData as { images: string }).images;
const assets: Assets = {
  bytes: async (n) => new Uint8Array(await readFile(join(dir, n))),
  range: async (n, a, b) => { const f = await open(join(dir, n)); try { const buf = new Uint8Array(b - a); await f.read(buf, 0, b - a, a); return buf; } finally { await f.close(); } },
};
const port = parentPort!;
serve({ post: (m) => port.postMessage(m), onMessage: (f) => port.on('message', f as (m: unknown) => void) }, (emit) => new Machine(assets, emit));
