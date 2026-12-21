import type { Decompress } from './disk.ts';
/** Zstandard decoder on a small Wasm module. The same code path runs in browsers and in Node. */
export function zstdDecoder(module: WebAssembly.Module): Decompress {
  const x = new WebAssembly.Instance(module, {}).exports as unknown as { memory: WebAssembly.Memory; reserve(n: number): number; decompress(d: number, cap: number, s: number, n: number): number };
  return (src, size) => {
    const p = x.reserve(size + src.length + 64); if (!p) throw new Error('zstd: out of memory');
    const s = p + size + 32; new Uint8Array(x.memory.buffer).set(src, s);
    const n = x.decompress(p, size, s, src.length); if (n !== size) throw new Error('zstd: corrupt data');
    return new Uint8Array(x.memory.buffer).slice(p, p + size);
  };
}
