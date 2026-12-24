/** Block devices: a read-only chunked base plus a copy-on-write overlay in 4 KiB blocks. */
const BLOCK = 4096;
export interface ImageIndex { format: 1; size: number; chunkSize: number; file: string; /** compressed length and SHA-256 prefix. Length 0 means the chunk is all zero */ chunks: Array<[number, string]>; /** chunks a normal boot reads, in order */ hot?: number[] }
/** Reads bytes of the compressed image file. */
export type RangeReader = (start: number, end: number) => Promise<Uint8Array>;
export type Decompress = (src: Uint8Array, size: number) => Uint8Array;
/** Optional persistent cache of compressed bytes, addressed like the image file. */
export interface ChunkCache { get(chunk: number, offset: number, length: number): Uint8Array | undefined; put(chunk: number, offset: number, bytes: Uint8Array): void }
/** Reads parts of files over HTTP. When the server ignores `Range`, one answer is kept and serves every later read. */
export function rangeFetcher(get: (name: string, init: RequestInit) => Promise<Response>): (name: string, a: number, b: number) => Promise<Uint8Array> {
  const whole = new Map<string, Promise<Uint8Array>>(), first = new Map<string, Promise<unknown>>();  // the first answer says what the server can do, so the other reads wait for it
  return async (name, a, b) => {
    const one = first.get(name); if (one) await one.catch(() => {}); const old = whole.get(name); if (old) return (await old).subarray(a, b);
    const ask = get(name, { headers: { Range: `bytes=${a}-${b - 1}` } }); if (!first.has(name)) { first.set(name, ask); ask.catch(() => first.delete(name)); }
    const r = await ask; if (r.status === 206) return new Uint8Array(await r.arrayBuffer());
    let all = whole.get(name); if (all) void r.body?.cancel(); else { all = r.arrayBuffer().then((x) => new Uint8Array(x)); whole.set(name, all); all.catch(() => whole.delete(name)); }
    return (await all).subarray(a, b);
  };
}
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

export class ChunkedImage {
  readonly index: ImageIndex; private readonly offsets: number[] = [];
  private readonly mem = new Map<number, Uint8Array>(); private readonly loading = new Map<number, Promise<void>>();
  private readonly read: RangeReader; private readonly unzip: Decompress; private readonly cache?: ChunkCache; private readonly maxChunks: number;
  readonly touched: number[] = []; stats = { fetchedBytes: 0, requests: 0, cacheHits: 0 };
  constructor(index: ImageIndex, read: RangeReader, unzip: Decompress, cache?: ChunkCache, memoryMib = 64) {
    this.index = index; this.read = read; this.unzip = unzip; this.cache = cache; this.maxChunks = Math.max(8, (memoryMib * 1048576) / index.chunkSize);
    let o = 0; for (const [len] of index.chunks) { this.offsets.push(o); o += len; }
  }
  /** Decompressed chunk when it is already in memory. */
  peek(i: number): Uint8Array | undefined { const c = this.mem.get(i); if (c) { this.mem.delete(i); this.mem.set(i, c); } return c; }
  isZero(i: number): boolean { return !this.index.chunks[i]?.[0]; }
  load(i: number): Promise<void> { return this.loadRun(i, 1); }
  /** Fetch the chunks that a normal boot needs, before the guest asks. It is done when they are here. */
  async prefetch(): Promise<void> { const h = [...(this.index.hot ?? [])].sort((a, b) => a - b), runs: Array<Promise<void>> = []; for (let i = 0; i < h.length;) { let n = 1; while (i + n < h.length && h[i + n] === h[i]! + n && n < 16) n++; runs.push(this.loadRun(h[i]!, n).catch(() => {})); i += n; } await Promise.all(runs); }
  private loadRun(first: number, count: number): Promise<void> {
    const want: number[] = [], wait: Array<Promise<void>> = [];
    for (let i = first; i < first + count && i < this.index.chunks.length; i++) { if (this.mem.has(i) || this.isZero(i)) continue; const l = this.loading.get(i); if (l) wait.push(l); else want.push(i); }
    for (let i = 0; i < want.length;) { let n = 1; while (i + n < want.length && want[i + n] === want[i]! + n) n++; const run = want.slice(i, i + n), p = this.fetchRun(run).finally(() => run.forEach((c) => this.loading.delete(c))); run.forEach((c) => this.loading.set(c, p)); wait.push(p); i += n; }
    return Promise.all(wait).then(() => {});
  }
  private async fetchRun(run: number[]): Promise<void> {
    const miss: number[] = []; for (const i of run) { const c = this.cache?.get(i, this.offsets[i]!, this.index.chunks[i]![0]); if (c && (await this.accept(i, c))) this.stats.cacheHits++; else miss.push(i); }
    if (!miss.length) return;
    const a = this.offsets[miss[0]!]!, last = miss[miss.length - 1]!, b = this.offsets[last]! + this.index.chunks[last]![0];
    for (let attempt = 0; ; attempt++) {
      try {
        const buf = await this.read(a, b); this.stats.requests++; this.stats.fetchedBytes += buf.length;
        for (const i of miss) { const o = this.offsets[i]! - a, z = buf.subarray(o, o + this.index.chunks[i]![0]); if (!(await this.accept(i, z))) throw new Error(`chunk ${i} failed its hash check`); this.cache?.put(i, this.offsets[i]!, z); }
        return;
      } catch (e) { if (attempt >= 3) throw e; await new Promise((r) => setTimeout(r, 100 * 4 ** attempt)); }
    }
  }
  private async accept(i: number, z: Uint8Array): Promise<boolean> {
    if (z.length !== this.index.chunks[i]![0] || !hex(await crypto.subtle.digest('SHA-256', z as Uint8Array<ArrayBuffer>)).startsWith(this.index.chunks[i]![1])) return false;
    this.mem.set(i, this.unzip(z, Math.min(this.index.chunkSize, this.index.size - i * this.index.chunkSize))); this.touched.push(i);
    while (this.mem.size > this.maxChunks) this.mem.delete(this.mem.keys().next().value!);
    return true;
  }
}

/** Store for overlay blocks, in numbered slots. */
export interface BlockLog { append(b: Uint8Array): number; read(slot: number, dst: Uint8Array): void; write(slot: number, b: Uint8Array): void; flush(): void; close(): void; readonly kind: 'opfs' | 'memory' }
export class MemoryLog implements BlockLog {
  readonly kind = 'memory'; private segs: Uint8Array[] = []; private n = 0; private static readonly PER = 256;
  private at(s: number): Uint8Array { const o = (s % MemoryLog.PER) * BLOCK; return this.segs[Math.floor(s / MemoryLog.PER)]!.subarray(o, o + BLOCK); }
  append(b: Uint8Array): number { if (this.n % MemoryLog.PER === 0) this.segs.push(new Uint8Array(MemoryLog.PER * BLOCK)); this.at(this.n).set(b); return this.n++; }
  read(s: number, d: Uint8Array): void { d.set(this.at(s)); } write(s: number, b: Uint8Array): void { this.at(s).set(b); } flush(): void {} close(): void { this.segs = []; }
}
export interface DiskSnapshot { map: Map<number, number> }

export class CowDisk {
  readonly size: number; readonly readonly: boolean; readonly base?: ChunkedImage; readonly log: BlockLog;
  private map = new Map<number, number>();
  /** How many maps, live or in a snapshot, use each slot. A shared slot is never rewritten, and an unused one is taken again. */
  private refs: number[] = []; private free: number[] = [];
  constructor(o: { size: number; readonly?: boolean; base?: ChunkedImage; log?: BlockLog }) { this.size = o.size; this.readonly = !!o.readonly; this.base = o.base; this.log = o.log ?? new MemoryLog(); }
  /** Chunks that must load before `read` can run synchronously. */
  private missing(off: number, len: number): Promise<void> | undefined {
    if (!this.base) return undefined; const cs = this.base.index.chunkSize, w: Array<Promise<void>> = [];
    for (let c = Math.floor(off / cs); c * cs < off + len; c++) { if (this.base.isZero(c) || this.base.peek(c)) continue; let need = false; for (let b = Math.max(off, c * cs); b < Math.min(off + len, (c + 1) * cs); b += BLOCK) if (!this.map.has(Math.floor(b / BLOCK))) { need = true; break; } if (need) w.push(this.base.load(c)); }
    return w.length ? Promise.all(w).then(() => {}) : undefined;
  }
  private tmp = new Uint8Array(BLOCK);
  private readSync(off: number, dst: Uint8Array): boolean {
    for (let i = 0; i < dst.length;) {
      const p = off + i, b = Math.floor(p / BLOCK), o = p % BLOCK, n = Math.min(BLOCK - o, dst.length - i), slot = this.map.get(b), d = dst.subarray(i, i + n);
      if (slot !== undefined) { if (n === BLOCK) this.log.read(slot, d); else { this.log.read(slot, this.tmp); d.set(this.tmp.subarray(o, o + n)); } }
      else if (this.base && p < this.base.index.size) { const cs = this.base.index.chunkSize, ci = Math.floor(p / cs); if (this.base.isZero(ci)) { d.fill(0); i += n; continue; } const c = this.base.peek(ci); if (!c) return false; const s = c.subarray(p % cs, (p % cs) + n); d.fill(0); d.set(s); }
      else d.fill(0);
      i += n;
    }
    return true;
  }
  /** `true` when done at once, otherwise a promise. */
  read(off: number, dst: Uint8Array): true | Promise<void> {
    if (off + dst.length > this.size) return Promise.reject(new Error('read past the end of the disk'));
    if (this.readSync(off, dst)) return true;
    return this.retry(off, dst.length, () => this.readSync(off, dst));
  }
  private async retry(off: number, len: number, f: () => boolean): Promise<void> { for (let i = 0; i < 8; i++) { await this.missing(off, len); if (f()) return; } throw new Error('chunk cache too small for this read'); }
  write(off: number, src: Uint8Array): true | Promise<void> {
    if (this.readonly) return Promise.reject(new Error('read-only disk')); if (off + src.length > this.size) return Promise.reject(new Error('write past the end of the disk'));
    if (off % BLOCK || src.length % BLOCK) {  // partial blocks: read, merge, write
      const a = Math.floor(off / BLOCK) * BLOCK, e = Math.ceil((off + src.length) / BLOCK) * BLOCK, buf = new Uint8Array(e - a), copy = src.slice();
      const merge = () => { if (!this.readSync(a, buf)) return false; buf.set(copy, off - a); this.write(a, buf); return true; };  // in one go, so that two writes to one block both stay
      return merge() || this.retry(a, buf.length, merge);
    }
    for (let i = 0; i < src.length; i += BLOCK) { const b = (off + i) / BLOCK, s = this.map.get(b), d = src.subarray(i, i + BLOCK); if (s !== undefined && this.refs[s] === 1) this.log.write(s, d); else { this.map.set(b, this.store(d)); if (s !== undefined) this.refs[s]!--; } }
    return true;
  }
  private store(d: Uint8Array): number { const s = this.free.pop(); if (s === undefined) { const n = this.log.append(d); this.refs[n] = 1; return n; } this.log.write(s, d); this.refs[s] = 1; return s; }
  private drop(m: Map<number, number>): void { for (const s of m.values()) if (!--this.refs[s]!) this.free.push(s); }
  private share(m: Map<number, number>): Map<number, number> { for (const s of m.values()) this.refs[s]!++; return new Map(m); }
  flush(): void { this.log.flush(); }
  snapshot(): DiskSnapshot { return { map: this.share(this.map) }; }
  restore(s: DiskSnapshot): void { const m = this.share(s.map); this.drop(this.map); this.map = m; }
  /** The snapshot is no longer needed. */
  release(s: DiskSnapshot): void { this.drop(s.map); s.map = new Map(); }
  /** Overlay content of a snapshot, for export and fork. */
  dump(s: DiskSnapshot): Array<[number, Uint8Array<ArrayBuffer>]> { return [...s.map].map(([b, slot]) => { const d = new Uint8Array(BLOCK); this.log.read(slot, d); return [b, d]; }); }
  load(blocks: Array<[number, Uint8Array]>): void { this.drop(this.map); this.map = new Map(blocks.map(([b, d]) => [b, this.store(d)])); }
  get overlayBytes(): number { return this.map.size * BLOCK; }
}
