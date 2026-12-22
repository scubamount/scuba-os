/** Browser worker entry: one machine, files over HTTP with an OPFS cache. */
import { rangeFetcher } from './disk.ts';
import { type Assets, Machine } from './machine.ts';
import { openCache, openLog } from './opfs.ts';
import { type Request, serve } from './sandbox.ts';
const scope = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null };
let base = '';
const get = async (name: string, init?: RequestInit) => { const r = await fetch(new URL(name, base), init); if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`); return r; };
const assets: Assets = {
  bytes: async (n) => new Uint8Array(await (await get(n, n === 'manifest.json' ? { cache: 'no-cache' } : undefined)).arrayBuffer()),
  range: rangeFetcher(get),
  cache: openCache, log: openLog,
};
let handle: ((m: never) => void) | undefined;
let machine: Machine | undefined;
serve({ post: (m) => scope.postMessage(m), onMessage: (f) => { handle = f; } }, (emit) => (machine = new Machine(assets, emit)));
scope.onmessage = ({ data }: MessageEvent<{ base: string } | { close: true } | Request>) => { if ('base' in data) base = data.base; else if ('close' in data) machine?.kill(); else handle?.(data as never); };
