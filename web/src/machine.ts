/** One virtual machine. Runs in a worker. Everything the SDK can do is a public method here. */
import { AgentClient, type DirEntry, type ExecOptions, type ExecResult, type FileInfo } from './agent.ts';
import { Core, FLAG, PAGE, RUN } from './core.ts';
import { type BlockLog, ChunkedImage, type ChunkCache, CowDisk, type Decompress, type ImageIndex } from './disk.ts';
import { SandboxError } from './errors.ts';
import { chord, charKey } from './keys.ts';
import { encodePng } from './png.ts';
import { SnapshotManager, type SnapshotImage } from './snapshot.ts';
import { zstdDecoder } from './zstd.ts';

export interface Manifest { version: 1; core: string; coreTail: string; zstd: string; kernel: { file: string; size: number }; initramfs: { file: string; size: number }; root?: string; data?: string; prefetchRoot?: boolean }
/** How the machine reaches its files. HTTP in browsers, the filesystem in Node. */
export interface Assets { bytes(name: string): Promise<Uint8Array<ArrayBuffer>>; range(name: string, start: number, end: number): Promise<Uint8Array>; cache?(name: string, size: number): Promise<ChunkCache | undefined>; log?(name: string): Promise<BlockLog | undefined> }
export interface BootOptions {
  mode?: 'shell' | 'desktop'; ramMib?: number; width?: number; height?: number;
  /** `virtual`: guest time follows executed instructions, and idle time is skipped. */ clock?: 'wall' | 'virtual';
  cmdline?: string; dispatch?: 'switch' | 'tail';
  /** WebSocket URL of an egress proxy. Without it the guest has no network device. */ networkProxy?: string;
  bootTimeoutMs?: number; from?: SnapshotImage;
}
export interface SnapshotInfo { id: string; label?: string; createdAt: number; tookMs: number }
export interface WindowInfo { id: string; title: string; x: number; y: number; width: number; height: number; focused: boolean }
export interface Observation { png: Uint8Array<ArrayBuffer>; width: number; height: number; pointer: { x: number; y: number }; windows: WindowInfo[]; /** Why the guest could not list its windows. */ windowsError?: string; focused?: string }
export interface Stats { instructions: number; mips: number; guestMs: number; idle: boolean; ramMib: number; snapshotBytes: number; storage: string; counters: Record<string, number>; disk: { fetchedBytes: number; requests: number; cacheHits: number } }
export type MachineEvent = { type: 'stage'; stage: 'download' | 'linux' | 'desktop' } | { type: 'serial'; data: Uint8Array } | { type: 'exit'; reason: 'poweroff' | 'reboot' | 'panic' | 'fault' | 'killed'; message?: string } | { type: 'display'; memory: WebAssembly.Memory; offset: number; width: number; height: number; control: SharedArrayBuffer };

const tick: () => Promise<void> = typeof setImmediate === 'function' ? () => new Promise((r) => setImmediate(r)) : (() => { const c = new MessageChannel(), q: Array<() => void> = []; c.port1.onmessage = () => q.shift()?.(); return () => new Promise<void>((r) => { q.push(r); c.port2.postMessage(0); }); })();
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const BTN = { left: 0x110, right: 0x111, middle: 0x112 } as const;
/** What a boot needs from outside. */
interface Loaded { m: Manifest; core: WebAssembly.Module; unzip: Decompress; kernel: Uint8Array | null; initramfs: Uint8Array | null; images: ChunkedImage[] }
/** Instructions in one slice while a message still waits for room. The next part must come before the guest has read the last one: a guest that has nothing to read lets a virtual clock jump. */
const FED = 2e4;
/** Boots with the same key need the same files. */
const needs = (o: BootOptions) => [o.from?.mode ?? o.mode ?? 'shell', o.dispatch, !!o.from].join();
export type Button = keyof typeof BTN;

export class Machine {
  private core!: Core; private agent!: AgentClient; private snaps!: SnapshotManager; private disks: CowDisk[] = []; private images: ChunkedImage[] = [];
  private opt!: Required<Pick<BootOptions, 'mode' | 'ramMib' | 'width' | 'height' | 'clock'>> & BootOptions;
  private state: 'new' | 'running' | 'dead' = 'new'; private holds = 0; private wakeUp?: () => void; private frozen = 0; private sleeps = 0;
  private netQueue: Uint8Array[] = []; private toGuest: Array<{ port: number; bytes: Uint8Array }> = []; private mips = 200; private slice = 400_000; private t0 = 0; private lastFb = 0; private lastBusyUs = 0; private lastFbUs = 0; private idle = false;
  private ctl!: Int32Array; private pointer = { x: 0, y: 0 }; private ws?: WebSocket; private blkErrors = 0; private bootArgs?: BootOptions; private serialLog = ''; private booting = false; private lost?: (e: unknown) => void;
  /** The guest has part of the first message in `toGuest`. While `draining` is set, no new message starts. */
  private partial = false; private draining = 0;
  private readonly assets: Assets; private readonly emit: (e: MachineEvent) => void;
  constructor(assets: Assets, emit: (e: MachineEvent) => void) { this.assets = assets; this.emit = emit; }

  // ---- lifecycle ----
  private loaded?: { key: string; files: Promise<Loaded> };
  /** Downloads, checks and compiles everything that `boot` needs with these options, and starts nothing. The start then has no download in it. */
  async prepare(o: BootOptions = {}): Promise<void> {
    if (this.state === 'running' || this.booting) throw new SandboxError('busy', 'already running');
    const files = this.load(o, true); this.loaded = { key: needs(o), files }; try { await Promise.all((await files).images.map((i) => i.prefetch())); } catch (e) { this.loaded = undefined; throw e; }
  }
  private async load(o: BootOptions, preparing = false): Promise<Loaded> {
    const im = o.from, m = JSON.parse(new TextDecoder().decode(await this.assets.bytes('manifest.json'))) as Manifest, images: ChunkedImage[] = [];
    const [core, zstd, kernel, initramfs] = await Promise.all([this.assets.bytes(o.dispatch === 'tail' ? m.coreTail : m.core).then((b) => WebAssembly.compile(b)), this.assets.bytes(m.zstd).then((b) => WebAssembly.compile(b)), im ? null : this.assets.bytes(m.kernel.file), im ? null : this.assets.bytes(m.initramfs.file)]), unzip = zstdDecoder(zstd);
    if ((im?.mode ?? o.mode) === 'desktop') {
      if (!m.root || !m.data) throw new SandboxError('unsupported', 'this build has no desktop image');
      for (const name of [m.root, m.data]) {
        const index = JSON.parse(new TextDecoder().decode(await this.assets.bytes(name))) as ImageIndex;
        if (preparing && m.prefetchRoot && name === m.root) index.hot = index.chunks.map((_, i) => i);
        const base = new ChunkedImage(index, (a, b) => this.assets.range(index.file, a, b), unzip, await this.assets.cache?.(index.file, index.chunks.reduce((n, c) => n + c[0], 0)));
        images.push(base); void base.prefetch();
      }
    }
    return { m, core, unzip, kernel, initramfs, images };
  }
  async boot(o: BootOptions = {}): Promise<{ bootMs: number; instructions: number }> {
    if (this.state === 'running' || this.booting) throw new SandboxError('busy', 'already running');
    this.booting = true; try { return await this.start(o); } finally { this.booting = false; }
  }
  private async start(o: BootOptions): Promise<{ bootMs: number; instructions: number }> {
    const start = performance.now(), im = o.from;
    this.opt = { ...o, mode: (im?.mode as 'shell') ?? o.mode ?? 'shell', ramMib: im?.ramMib ?? o.ramMib ?? 128, width: im?.width ?? o.width ?? 1024, height: im?.height ?? o.height ?? 768, clock: (im?.clock as 'wall') ?? o.clock ?? 'wall' };
    this.bootArgs = { ...this.opt, from: undefined }; const { ramMib, width, height } = this.opt; if (ramMib < 32 || ramMib > 512 || width % 8 || width > 1920 || height > 1200) throw new SandboxError('invalid', 'ramMib must be 32 to 512, and the screen at most 1920x1200');
    this.emit({ type: 'stage', stage: 'download' });
    const before = this.loaded; this.loaded = undefined; const { m, core, unzip, kernel, initramfs, images } = await (before?.key === needs(o) ? before.files : this.load(o));
    this.images = images; this.disks = []; for (const [i, base] of images.entries()) this.disks.push(new CowDisk({ size: base.index.size, readonly: i === 0, base, log: i ? await this.assets.log?.('overlay') : undefined }));
    this.core = new Core(core, { console: (p, b) => this.onConsole(p, b), blk: (d, t, s, g, tag) => this.onBlk(d, t, s, g, tag), net: (f) => { if (this.ws?.readyState === 1) this.ws.send(f as Uint8Array<ArrayBuffer>); } }, { ramMib, width, height, flags: (this.opt.clock === 'virtual' ? FLAG.VIRTUAL : 0) | (o.networkProxy ? FLAG.NET : 0) });
    this.toGuest = []; this.partial = false; this.agent = new AgentClient((b) => { this.toGuest.push({ port: 1, bytes: b }); this.wake(); });
    this.snaps = new SnapshotManager(this.core, this.disks);
    this.ctl = new Int32Array(new SharedArrayBuffer(4 + Math.ceil((width * height * 4) / PAGE / 32) * 4)); this.serialLog = '';
    if (o.networkProxy) this.connect(o.networkProxy);
    this.disks.forEach((d, i) => this.core.x.sc_set_disk(i, d.size, d.readonly ? 1 : 0));
    this.state = 'running'; this.t0 = performance.now(); this.frozen = 0; this.lastFbUs = this.lastBusyUs = 0;
    if (im) {
      this.snaps.load(im); this.t0 = performance.now() - im.guestUs / 1000; this.agent.reset(new SandboxError('restored', 'restored'), true); this.snaps.take(im.guestUs, 'origin');
    } else {
      this.core.x.sc_set_epoch_us(Date.now() * 1000);
      this.core.boot(unzip(kernel!, m.kernel.size), unzip(initramfs!, m.initramfs.size), `quiet console=hvc0 panic=-1 scuba.mode=${this.opt.mode} ${o.cmdline ?? ''}`.trim(), crypto.getRandomValues(new Uint8Array(64)));
    }
    this.emit({ type: 'display', memory: this.core.memory, offset: this.core.ram + this.core.x.sc_fb_offset(), width, height, control: this.ctl.buffer as SharedArrayBuffer });
    this.emit({ type: 'stage', stage: 'linux' }); void this.loop();
    if (im) await this.resync();
    else await this.within(o.bootTimeoutMs ?? 60_000, 'boot', () => Promise.race([new Promise<never>((_, no) => { this.lost = no; }), (async () => {
      await this.agent.whenReady(); this.emit({ type: 'stage', stage: 'desktop' });
      if (this.opt.mode === 'desktop') { const r = await this.agent.exec('i=0; while [ ! -e /run/desktop-ready ]; do i=$((i+1)); [ $i -gt 3000 ] && exit 1; sleep 0.01; done', { timeoutMs: 60_000 }); if (r.exitCode) throw new SandboxError('agent-unavailable', `desktop did not start: ${this.serialLog.slice(-400)}`); }
    })()])).finally(() => { this.lost = undefined; });
    this.core.compile();  // not earlier: a start runs too little code twice to pay for a compiler
    return { bootMs: performance.now() - start, instructions: this.core.x.sc_counter(0) };
  }
  async reset(): Promise<{ bootMs: number; instructions: number }> {
    if (this.booting) throw new SandboxError('busy', 'the machine is starting');
    this.stop('killed', false); this.booting = true; try { await tick(); this.state = 'new'; return await this.start(this.bootArgs ?? {}); } finally { this.booting = false; }
  }
  kill(): void { this.stop('killed', true); }
  private stop(reason: Extract<MachineEvent, { type: 'exit' }>['reason'], tell: boolean, message?: string): void {
    if (this.state !== 'running') return; this.state = 'dead'; this.ws?.close(); this.agent.reset(new SandboxError('exited', `the machine stopped: ${reason}`), false); this.disks.forEach((d) => d.log.close()); this.lost?.(new SandboxError('exited', `the machine stopped before it was ready: ${reason}`)); this.wake(); if (tell) this.emit({ type: 'exit', reason, message });
  }
  private live(): void { if (this.state !== 'running') throw new SandboxError('exited', 'the machine is not running'); }
  private async within<T>(ms: number, what: string, f: () => Promise<T>): Promise<T> {
    this.live(); this.holds++; this.wake(); let t: ReturnType<typeof setTimeout> | undefined; const { done, cancel } = this.agent.track(f);
    try { return await Promise.race([done, new Promise<never>((_, no) => { t = setTimeout(() => { const e = new SandboxError('timeout', `${what} took longer than ${ms} ms`); no(e); cancel(e); }, ms); })]); } finally { clearTimeout(t); this.holds--; }
  }

  // ---- run loop ----
  private wake(): void { this.wakeUp?.(); this.wakeUp = undefined; }
  private pause(ms?: number): Promise<void> { return new Promise((r) => { const t = ms === undefined ? undefined : setTimeout(r, ms); this.wakeUp = () => { clearTimeout(t); r(); }; }); }
  private guestUs(): number { return this.core.x.sc_counter(1) / 10; }
  private async loop(): Promise<void> {
    const { x } = this.core, core = this.core, virt = this.opt.clock === 'virtual';
    try {
      while (this.state === 'running' && core === this.core) {
        if (this.frozen || (virt && !this.holds && !this.agent.inflight && !this.toGuest.length)) { this.idle = true; await this.pause(); continue; }
        while (this.toGuest.length && (this.partial || !this.draining)) { const q = this.toGuest[0]!, n = this.core.consoleIn(q.port, q.bytes); if (n === q.bytes.length) { this.partial = false; this.toGuest.shift(); continue; } if (!n) break; this.partial = true; q.bytes = q.bytes.subarray(n); }
        while (this.netQueue.length && this.core.netIn(this.netQueue[0]!)) this.netQueue.shift();  // keep what the guest cannot take yet
        const a = performance.now(), i0 = x.sc_counter(0), slice = virt && this.toGuest.length ? Math.min(this.slice, FED) : this.slice, r = x.sc_run(slice, (a - this.t0) * 1000), ms = performance.now() - a, n = x.sc_counter(0) - i0;
        if (n > 50_000 && ms > 0.05) { this.mips += 0.1 * (n / ms / 1000 - this.mips); this.slice = Math.min(4e6, Math.max(1e5, this.mips * 4000)); if (!virt) x.sc_set_ipt(Math.max(1, Math.round(this.mips / 10))); }
        const us = this.guestUs(); if (n > slice / 2) this.lastBusyUs = us;
        if (a - this.lastFb > 8 || (virt && this.holds)) { this.lastFb = a; this.publishFrame(us); }
        if (r >= RUN.POWEROFF) { this.stop(r === RUN.POWEROFF ? 'poweroff' : r === RUN.PANIC || /Kernel panic/.test(this.serialLog) ? 'panic' : 'reboot', true, this.serialLog.slice(-600)); return; }
        this.idle = r === RUN.IDLE; if (this.idle) this.sleeps++;
        if (r === RUN.IDLE && !this.toGuest.length) { const w = x.sc_idle_us() / 1000; if (virt && w >= 0) await tick(); else if (w < 0) { this.publishFrame(us); await this.pause(this.holds ? 20 : 250); } else if (w > 0.7) await this.pause(Math.min(w, 20)); else await tick(); } else await tick();
      }
    } catch (e) { this.stop('fault', true, String((e as Error).stack ?? e)); }
  }
  private publishFrame(us: number): void {
    const { x } = this.core; if (!x.sc_fb_collect()) return; this.lastFbUs = us;
    const words = this.ctl.length - 1, src = new Int32Array(this.core.memory.buffer, x.sc_scratch(), words); for (let i = 0; i < words; i++) if (src[i]) Atomics.or(this.ctl, i + 1, src[i]!); Atomics.add(this.ctl, 0, 1); Atomics.notify(this.ctl, 0);
  }
  private onConsole(port: number, b: Uint8Array): void { if (port === 1) { this.agent.receive(b); return; } this.serialLog = (this.serialLog + new TextDecoder().decode(b)).slice(-16384); this.emit({ type: 'serial', data: b }); }
  private onBlk(dev: number, type: number, sector: number, segs: Uint32Array, tag: number): number {
    const d = this.disks[dev], { core } = this; if (!d) return -1; if (type === 4) { d.flush(); return 0; }
    let off = sector * 512; const wait: Array<Promise<void>> = [];
    try { for (let i = 0; i < segs.length; i += 2) { const at = core.ram + segs[i]!, v = core.u8.subarray(at, at + segs[i + 1]!), r = type === 1 ? d.write(off, v) : d.read(off, v); if (r !== true) wait.push(r); off += segs[i + 1]!; } } catch { this.blkErrors++; return -1; }  // for example a full OPFS quota
    if (!wait.length) return 0;
    Promise.all(wait).then(() => core.x.sc_blk_done(tag, 1), (e) => { this.blkErrors++; core.x.sc_blk_done(tag, 0); this.lost?.(new SandboxError('io', `a part of the disk did not load: ${(e as Error).message}`)); }).then(() => this.wake()); return 1;
  }
  private connect(url: string): void { const w = new WebSocket(url); w.binaryType = 'arraybuffer'; w.onmessage = (e) => { const { byteLength: n } = e.data as ArrayBuffer; if (this.state === 'running' && n <= 2048 && this.netQueue.length < 512) { this.netQueue.push(new Uint8Array(e.data as ArrayBuffer)); this.wake(); } }; this.ws = w; }

  // ---- commands and files ----
  exec(cmd: string | string[], o: ExecOptions = {}, onData?: (s: 'stdout' | 'stderr', b: Uint8Array) => void): Promise<ExecResult> {
    const env = this.opt.mode === 'desktop' ? { DISPLAY: ':0', HOME: '/root', ...o.env } : o.env, t = o.timeoutMs ?? 30_000; if (!(t >= 1)) return Promise.reject(new SandboxError('invalid', 'timeoutMs must be 1 or more'));
    const timeoutMs = Math.min(Math.ceil(t), 86_400_000); return this.within(timeoutMs + 5_000, 'exec', () => this.agent.exec(cmd, { ...o, env, timeoutMs }, onData));
  }
  readFile(path: string): Promise<Uint8Array<ArrayBuffer>> { return this.within(60_000, 'readFile', () => this.agent.readFile(path)); }
  writeFile(path: string, data: Uint8Array | string, mode?: number): Promise<void> { return this.within(60_000, 'writeFile', () => this.agent.writeFile(path, typeof data === 'string' ? new TextEncoder().encode(data) : data, mode)); }
  stat(path: string): Promise<FileInfo> { return this.within(10_000, 'stat', () => this.agent.stat(path)); }
  list(path: string): Promise<DirEntry[]> { return this.within(10_000, 'list', () => this.agent.list(path)); }
  writeSerial(data: string | Uint8Array): void { this.live(); this.toGuest.push({ port: 0, bytes: typeof data === 'string' ? new TextEncoder().encode(data) : data }); this.holds++; this.wake(); setTimeout(() => this.holds--, 250); }
  serialTail(): string { return this.serialLog; }

  // ---- snapshots ----
  /** Runs `f` at a slice boundary with no disk request in flight. With `whole`, also with no message to or from the agent cut in two: the rest of it would be lost. */
  private async quiesce<T>(whole: boolean, f: () => T): Promise<T> {
    this.live(); const deadline = performance.now() + 5000, d = whole ? 1 : 0; this.holds++; this.draining += d; this.wake();
    try {
      while (this.core.x.sc_blk_inflight() || (whole && (this.partial || this.agent.midFrame))) { if (performance.now() > deadline) throw new SandboxError('busy', 'the guest did not finish its disk requests and messages'); await sleep(1); this.live(); }
      this.frozen++; try { return f(); } finally { this.frozen--; }
    } finally { this.holds--; this.draining -= d; this.wake(); }
  }
  snapshot(label?: string): Promise<SnapshotInfo> { return this.quiesce(true, () => { const a = performance.now(), s = this.snaps.take(this.guestUs(), label); return { id: s.id, label, createdAt: s.createdAt, tookMs: performance.now() - a }; }); }
  snapshots(): SnapshotInfo[] { return this.snaps.list().map((s) => ({ id: s.id, label: s.label, createdAt: s.createdAt, tookMs: 0 })); }
  deleteSnapshot(id: string): boolean { return this.snaps.delete(id); }
  /** Rolls the whole machine back. `restoreMs` covers pages, CPU, devices and disks. */
  async restore(id: string): Promise<{ restoreMs: number; pages: number }> {
    const r = await this.quiesce(false, () => {
      const s = this.snaps.get(id); if (!s) throw new SandboxError('not-found', `no snapshot ${id}`);
      const a = performance.now(), pages = this.snaps.restore(s); this.toGuest = []; this.netQueue = []; this.partial = false; this.t0 = performance.now() - s.guestUs / 1000; this.lastFbUs = this.lastBusyUs = s.guestUs; this.agent.reset(new SandboxError('restored', 'the machine was restored to a snapshot'), true); return { restoreMs: performance.now() - a, pages }; });
    await this.resync(); return r;
  }
  /** After a restore, and in a copy: fresh random numbers and the right time. A virtual clock goes on from where it was. */
  private resync(): Promise<void> { return this.within(5_000, 'resync', () => this.agent.sync(this.opt.clock === 'virtual' ? undefined : Date.now() * 1000, crypto.getRandomValues(new Uint8Array(32)))); }
  async exportSnapshot(id?: string): Promise<SnapshotImage> { const s = this.snaps.get(id ?? (await this.snapshot('export')).id); if (!s) throw new SandboxError('not-found', `no snapshot ${id}`); return this.snaps.dump(s, this.opt); }

  // ---- screen and input ----
  async screenshot(r: { x?: number; y?: number; width?: number; height?: number } = {}): Promise<Uint8Array<ArrayBuffer>> { this.live(); await this.drawn(); const x = r.x ?? 0, y = r.y ?? 0, w = r.width ?? this.core.width - x, h = r.height ?? this.core.height - y; if (x < 0 || y < 0 || w < 1 || h < 1 || x + w > this.core.width || y + h > this.core.height) throw new SandboxError('invalid', 'region is outside the screen'); return encodePng(this.core.readFramebuffer(x, y, w, h), w, h); }
  async windows(): Promise<WindowInfo[]> { if (this.opt.mode !== 'desktop') return []; const r = await this.exec(['scuba-windows'], { timeoutMs: 5000 }); return r.stdout.split('\n').filter(Boolean).map((l) => { const [id, x, y, w, h, f, ...t] = l.split('\t'); return { id: id!, x: Number(x), y: Number(y), width: Number(w), height: Number(h), focused: f === '1', title: t.join('\t') }; }); }
  async observe(): Promise<Observation> { await this.drawn(); let windowsError: string | undefined; const windows = await this.windows().catch((e: Error) => { windowsError = e.message; return []; }), png = await this.screenshot(); return { png, windowsError, width: this.core.width, height: this.core.height, pointer: { ...this.pointer }, windows, focused: windows.find((w) => w.focused)?.title }; }
  /** Host text to both guest selections, then Shift+Insert, which every program on the desktop accepts. */
  async paste(text: string): Promise<void> { await this.setClipboard(text); await this.key('shift+Insert'); }
  async setClipboard(text: string): Promise<void> { for (const sel of ['clipboard', 'primary']) await this.exec(['xclip', '-selection', sel], { stdin: text, timeoutMs: 5000 }); }
  async getClipboard(): Promise<string> { const r = await this.exec('xclip -o -selection clipboard 2>/dev/null || xclip -o -selection primary 2>/dev/null', { timeoutMs: 5000 }); return r.stdout; }
  /** Raw evdev events, for the page. dev 0 keyboard, 1 pointer. */
  input(ev: Array<[dev: number, type: number, code: number, value: number]>): void { if (this.state !== 'running') return; const used = new Set<number>(); for (const [d, t, c, v] of ev) { used.add(d); this.core.x.sc_input(d, t, c, v); if (d === 1 && t === 3) this.pointer[c ? 'y' : 'x'] = Math.round((v * ((c ? this.core.height : this.core.width) - 1)) / 32767); } for (const d of used) this.core.x.sc_input(d, 0, 0, 0); this.wake(); }
  /** Waits some guest time, and until the guest had the CPU for that long or went to sleep. A loaded host can let time pass without running the guest.
   * A virtual clock cannot, and it jumps over idle time: there the time alone counts, and a guest that sleeps with no timer set has nothing left to do. */
  private settle(guestMs: number): Promise<void> {
    const { x } = this.core, virt = this.opt.clock === 'virtual', until = this.guestUs() + guestMs * 1000, sleeps = this.sleeps, work = x.sc_counter(0) + guestMs * 2e5, still = () => this.idle && this.sleeps > sleeps + 1 && x.sc_idle_us() < 0 && !x.sc_blk_inflight();
    return this.within(5_000 + guestMs * 4, 'input', async () => { while (virt ? this.guestUs() < until && !still() : this.guestUs() < until || (this.sleeps === sleeps && x.sc_counter(0) < work)) { this.wake(); await (virt ? tick() : sleep(2)); } });
  }
  private abs(x: number, y: number): Array<[number, number, number, number]> { if (!(x >= 0 && y >= 0 && x < this.core.width && y < this.core.height)) throw new SandboxError('invalid', `(${x}, ${y}) is outside the ${this.core.width}x${this.core.height} screen`); const s = (v: number, m: number) => Math.min(32767, Math.ceil((v * 32767) / (m - 1))); return [[1, 3, 0, s(x, this.core.width)], [1, 3, 1, s(y, this.core.height)]]; }
  async move(x: number, y: number): Promise<void> { this.live(); this.input(this.abs(x, y)); await this.settle(10); }
  async click(x: number, y: number, o: { button?: Button; count?: number } = {}): Promise<void> { await this.move(x, y); const b = BTN[o.button ?? 'left']; for (let i = 0; i < (o.count ?? 1); i++) { this.input([[1, 1, b, 1]]); await this.settle(20); this.input([[1, 1, b, 0]]); await this.settle(30); } }
  async drag(from: { x: number; y: number }, to: { x: number; y: number }, button: Button = 'left'): Promise<void> { await this.move(from.x, from.y); this.input([[1, 1, BTN[button], 1]]); await this.settle(30); for (let i = 1; i <= 8; i++) await this.move(Math.round(from.x + ((to.x - from.x) * i) / 8), Math.round(from.y + ((to.y - from.y) * i) / 8)); this.input([[1, 1, BTN[button], 0]]); await this.settle(30); }
  async scroll(x: number, y: number, notches: number): Promise<void> { await this.move(x, y); for (let i = 0; i < Math.abs(notches); i++) { this.input([[1, 2, 8, notches > 0 ? -1 : 1]]); await this.settle(15); } }
  async type(text: string): Promise<void> { this.live(); const keys = [...text.replaceAll('\r\n', '\n')].map(charKey); for (const k of keys) { if (k.shift) this.input([[0, 1, 42, 1]]); this.input([[0, 1, k.code, 1]]); this.input([[0, 1, k.code, 0]]); if (k.shift) this.input([[0, 1, 42, 0]]); await this.settle(4); } }
  async key(combo: string): Promise<void> { this.live(); const k = chord(combo); for (const c of k) this.input([[0, 1, c, 1]]); await this.settle(15); for (const c of k.reverse()) this.input([[0, 1, c, 0]]); await this.settle(15); }
  /** A virtual clock stands still between two calls, so a program that was just started has drawn nothing yet. */
  private async drawn(): Promise<void> { if (this.opt.clock === 'virtual') await this.waitForIdle({ quietMs: 80, timeoutMs: 2000 }).catch(() => {}); }
  /** Resolves when the guest has been idle and the screen unchanged for `quietMs` of guest time.
   * A virtual clock jumps to the next timer in one go, and the guest does nothing until then: that time is quiet already. */
  async waitForIdle(o: { quietMs?: number; timeoutMs?: number } = {}): Promise<{ guestMs: number }> { const q = (o.quietMs ?? 100) * 1000, a = this.guestUs(), { x } = this.core, sleeps = this.sleeps, ahead = (t: number) => { if (this.opt.clock !== 'virtual' || this.lastBusyUs === t || x.sc_blk_inflight()) return 0; const w = x.sc_idle_us(); return w >= 0 ? w : this.idle && this.sleeps > sleeps + 1 ? Infinity : 0; }; return this.within(o.timeoutMs ?? 10_000, 'waitForIdle', async () => { for (;;) { const t = this.guestUs(); if (t + ahead(t) - Math.max(a, this.lastBusyUs, this.lastFbUs) >= q && !this.agent.inflight) return { guestMs: (t - a) / 1000 }; this.wake(); await (this.opt.clock === 'virtual' ? tick() : sleep(4)); } }); }

  stats(): Stats { const { x } = this.core, d = this.images.map((i) => i.stats); return { instructions: x.sc_counter(0), mips: Math.round(this.mips), guestMs: this.guestUs() / 1000, idle: this.idle, ramMib: this.opt.ramMib, snapshotBytes: this.snaps.storedBytes, storage: this.disks[1]?.log.kind ?? 'none', counters: { blocksDecoded: x.sc_counter(2), cacheFlushes: x.sc_counter(3), traps: x.sc_counter(4), interrupts: x.sc_counter(5), pageWalks: x.sc_counter(7), diskErrors: this.blkErrors, overlayBytes: this.disks[1]?.overlayBytes ?? 0 }, disk: { fetchedBytes: d.reduce((n, s) => n + s.fetchedBytes, 0), requests: d.reduce((n, s) => n + s.requests, 0), cacheHits: d.reduce((n, s) => n + s.cacheHits, 0) } }; }
  /** Chunks read so far, for building the boot prefetch list. */
  touchedChunks(): number[][] { return this.images.map((i) => [...i.touched]); }
}
