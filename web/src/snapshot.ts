/** Page-level snapshots. Snapshots share unchanged pages through reference counts. */
import { type Core, PAGE, PAGE_FLAG } from './core.ts';
import type { CowDisk, DiskSnapshot } from './disk.ts';
const PER = 1024;
class PageStore {
  private slabs: Uint8Array[] = []; private refs = new Uint32Array(PER); private free: number[] = []; private n = 1;  // index 0 is the zero page
  at(i: number): Uint8Array { const o = (i % PER) * PAGE; return this.slabs[Math.floor(i / PER)]!.subarray(o, o + PAGE); }
  add(src: Uint8Array): number {
    const i = this.free.pop() ?? this.n++; while (this.slabs.length <= Math.floor(i / PER)) this.slabs.push(new Uint8Array(PER * PAGE));
    if (i >= this.refs.length) { const r = new Uint32Array(this.refs.length * 2); r.set(this.refs); this.refs = r; }
    this.at(i).set(src); this.refs[i] = 1; return i;
  }
  keep(i: number): number { if (i) this.refs[i]!++; return i; }
  drop(i: number): void { if (i && --this.refs[i]! === 0) this.free.push(i); }
  get livePages(): number { return this.n - 1 - this.free.length; }
}
export interface Snapshot { id: string; label?: string; table: Uint32Array; state: Uint8Array<ArrayBuffer>; disks: DiskSnapshot[]; guestUs: number; createdAt: number }
/** Transferable form: only non-zero pages and written disk blocks. */
export interface SnapshotImage { version: 1; ramMib: number; width: number; height: number; clock: string; mode: string; guestUs: number; state: Uint8Array<ArrayBuffer>; pages: Uint32Array<ArrayBuffer>; data: Uint8Array<ArrayBuffer>; disks: Array<{ blocks: Uint32Array<ArrayBuffer>; data: Uint8Array<ArrayBuffer> }> }

export class SnapshotManager {
  private readonly store = new PageStore(); private readonly all = new Map<string, Snapshot>(); private current?: Snapshot; private seq = 1;
  private readonly core: Core; private readonly disks: CowDisk[];
  constructor(core: Core, disks: CowDisk[]) { this.core = core; this.disks = disks; }
  take(guestUs: number, label?: string): Snapshot {
    const { core } = this, flags = core.pageFlags, n = flags.length, table = new Uint32Array(n), prev = this.current;
    for (let p = 0; p < n; p++) table[p] = prev && !(flags[p]! & PAGE_FLAG.DIRTY) ? this.store.keep(prev.table[p]!) : core.x.sc_page_zero(p) ? 0 : this.store.add(core.u8.subarray(core.ram + p * PAGE, core.ram + (p + 1) * PAGE));
    core.x.sc_dirty_clear();
    const s: Snapshot = { id: `snap-${this.seq++}`, label, table, state: core.state.slice() as Uint8Array<ArrayBuffer>, disks: this.disks.map((d) => d.snapshot()), guestUs, createdAt: Date.now() };
    this.all.set(s.id, s); this.setCurrent(s); return s;
  }
  /** Copies back only the pages that differ. Returns how many. */
  restore(s: Snapshot): number {
    const { core } = this, flags = core.pageFlags, cur = this.current; let changed = 0;
    for (let p = 0; p < flags.length; p++) {
      const want = s.table[p]!; if (cur && !(flags[p]! & PAGE_FLAG.DIRTY) && cur.table[p] === want) continue;
      core.x.sc_touch(p); const a = core.ram + p * PAGE; if (want) core.u8.set(this.store.at(want), a); else core.u8.fill(0, a, a + PAGE); changed++;
    }
    core.state.set(s.state); if (core.x.sc_state_loaded()) throw new Error('snapshot does not match this machine');
    core.x.sc_dirty_clear(); this.disks.forEach((d, i) => d.restore(s.disks[i]!)); this.setCurrent(s); return changed;
  }
  private setCurrent(s: Snapshot): void { const old = this.current; this.current = s; if (old && old !== s && !this.all.has(old.id)) for (const i of old.table) this.store.drop(i); }
  get(id: string): Snapshot | undefined { return this.all.get(id); }
  list(): Snapshot[] { return [...this.all.values()]; }
  delete(id: string): boolean { const s = this.all.get(id); if (!s) return false; this.all.delete(id); this.disks.forEach((d, i) => d.release(s.disks[i]!)); if (s !== this.current) for (const i of s.table) this.store.drop(i); return true; }
  get storedBytes(): number { return this.store.livePages * PAGE; }
  dump(s: Snapshot, meta: { ramMib: number; clock: string; mode: string }): SnapshotImage {
    const used: number[] = []; s.table.forEach((v, p) => { if (v) used.push(p); });
    const data = new Uint8Array(used.length * PAGE); used.forEach((p, i) => data.set(this.store.at(s.table[p]!), i * PAGE));
    return { version: 1, ...meta, width: this.core.width, height: this.core.height, guestUs: s.guestUs, state: s.state.slice(), pages: Uint32Array.from(used), data,
      disks: this.disks.map((d, i) => { const b = d.dump(s.disks[i]!), out = new Uint8Array(b.length * PAGE); b.forEach(([, x], k) => out.set(x, k * PAGE)); return { blocks: Uint32Array.from(b, ([n]) => n), data: out }; }) };
  }
  /** Loads an image into a fresh machine. */
  load(im: SnapshotImage): void {
    const { core } = this; if (im.state.length !== core.state.length) throw new Error('snapshot was made by a different core version');
    core.u8.fill(0, core.ram, core.ram + core.ramBytes); im.pages.forEach((p, i) => core.u8.set(im.data.subarray(i * PAGE, (i + 1) * PAGE), core.ram + p * PAGE));
    core.state.set(im.state); if (core.x.sc_state_loaded()) throw new Error('snapshot does not match this machine');
    for (let p = 0; p < core.pageFlags.length; p++) core.x.sc_touch(p);
    im.disks.forEach((d, i) => this.disks[i]?.load(Array.from(d.blocks, (b, k) => [b, d.data.subarray(k * PAGE, (k + 1) * PAGE)])));
  }
}
