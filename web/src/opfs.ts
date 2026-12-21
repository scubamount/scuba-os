/** OPFS storage for the VM worker. A second tab cannot lock the same file, so every open can fail: callers fall back to memory. */
import type { BlockLog, ChunkCache } from './disk.ts';
const BLOCK = 4096;
interface SyncHandle { read(b: Uint8Array, o: { at: number }): number; write(b: Uint8Array, o: { at: number }): number; getSize(): number; truncate(n: number): void; close(): void }
type Dir = FileSystemDirectoryHandle & { keys(): AsyncIterableIterator<string> };
const dir = async (name: string): Promise<Dir> => (await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true })) as Dir;
const lock = async (d: Dir, name: string): Promise<SyncHandle> => (await d.getFileHandle(name, { create: true }) as unknown as { createSyncAccessHandle(): Promise<SyncHandle> }).createSyncAccessHandle();

/** Compressed chunks at the offsets of the image file. A hole reads as zero and fails the hash check, so no index is needed. */
export async function openCache(file: string, size: number): Promise<ChunkCache | undefined> {
  try {
    const d = await dir('scuba-cache'); for await (const k of d.keys()) if (k !== file && k.split('-')[0] === file.split('-')[0]) await d.removeEntry(k).catch(() => {});  // an older build of this image
    const h = await lock(d, file); if (h.getSize() < size) h.truncate(size);
    return { get(_c, off, len) { const b = new Uint8Array(len); return h.read(b, { at: off }) === len && b.some((v) => v) ? b : undefined; }, put(_c, off, b) { try { h.write(b, { at: off }); } catch { /* quota: the cache is optional */ } } };
  } catch { return undefined; }
}
/** Overlay blocks for one session. Files from closed tabs are removed at the next start. */
export async function openLog(): Promise<BlockLog | undefined> {
  try {
    const d = await dir('scuba-overlay'); for await (const k of d.keys()) await d.removeEntry(k).catch(() => {});  // fails for files that another tab holds open
    const name = crypto.randomUUID(), h = await lock(d, name); let n = 0;
    const write = (slot: number, b: Uint8Array) => { if (h.write(b, { at: slot * BLOCK }) !== b.length) throw new Error('overlay: short write'); };
    return { kind: 'opfs', append(b) { write(n, b); return n++; }, read(s, dst) { h.read(dst, { at: s * BLOCK }); }, write, flush() {}, close() { h.close(); void d.removeEntry(name).catch(() => {}); } };
  } catch { return undefined; }
}
