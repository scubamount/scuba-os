/** Browser worker entry: one machine, files over HTTP with an OPFS cache. */
import { type Assets, Machine } from './machine.ts';
import { openCache, openLog } from './opfs.ts';
import { type Request, serve } from './sandbox.ts';
const scope = self as unknown as { postMessage(m: unknown): void; onmessage: ((e: MessageEvent) => void) | null };
let base = ''; const whole = new Map<string, Promise<Uint8Array>>();
const get = async (name: string, init?: RequestInit) => { const r = await fetch(new URL(name, base), init); if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`); return r; };
const assets: Assets = {
  bytes: async (n) => new Uint8Array(await (await get(n, n === 'manifest.json' ? { cache: 'no-cache' } : undefined)).arrayBuffer()),
  range: async (n, a, b) => {
    const full = whole.get(n); if (full) return (await full).subarray(a, b);
    const r = await get(n, { headers: { Range: `bytes=${a}-${b - 1}` } }), body = new Uint8Array(await r.arrayBuffer());
    if (r.status === 206) return body; whole.set(n, Promise.resolve(body)); return body.subarray(a, b);  // this server ignores Range
  },
  cache: openCache, log: openLog,
};
let handle: ((m: never) => void) | undefined;
serve({ post: (m) => scope.postMessage(m), onMessage: (f) => { handle = f; } }, (emit) => new Machine(assets, emit));
scope.onmessage = ({ data }: MessageEvent<{ base: string } | Request>) => { if ('base' in data) base = data.base; else handle?.(data as never); };
