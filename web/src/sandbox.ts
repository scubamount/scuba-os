/** Public SDK: a typed proxy to a Machine in a worker. */
import type { DirEntry, ExecOptions, ExecResult, FileInfo } from './agent.ts';
import { type ErrorCode, SandboxError } from './errors.ts';
import type { BootOptions, Button, Machine, MachineEvent, Observation, SnapshotInfo, Stats, WindowInfo } from './machine.ts';
import type { SnapshotImage } from './snapshot.ts';

export type Request = { id: number; method: string; args: unknown[] };
export type Reply = { id: number; ok: true; value: unknown } | { id: number; ok: false; code: ErrorCode | 'internal'; message: string } | { id: number; stream: 'stdout' | 'stderr'; data: Uint8Array } | { event: MachineEvent };
export interface Endpoint { post(m: unknown): void; onMessage(f: (m: never) => void): void; /** The worker did not load, or it stopped. */ onLost(f: (why: string) => void): void; close(): void }
/** Serves one Machine over an endpoint. Used by both worker entry points. */
export function serve(ep: Pick<Endpoint, 'post' | 'onMessage'>, make: (emit: (e: MachineEvent) => void) => Machine): void {
  const m = make((event) => ep.post({ event }));
  ep.onMessage((async ({ id, method, args }: Request) => {
    try {
      const f = (m as unknown as Record<string, (...a: unknown[]) => unknown>)[method]; if (typeof f !== 'function') throw new SandboxError('invalid', `no method ${method}`);
      const value = await f.apply(m, method === 'exec' ? [...args.slice(0, 2), (stream: 'stdout' | 'stderr', data: Uint8Array) => { if (args[2]) ep.post({ id, stream, data }); }] : args); ep.post({ id, ok: true, value });
    } catch (e) { ep.post({ id, ok: false, code: e instanceof SandboxError ? e.code : 'internal', message: (e as Error).message }); }
  }) as (m: never) => void);
}

export interface ExecStreams { onStdout?: (text: string) => void; onStderr?: (text: string) => void }
export class Sandbox {
  private readonly ep: Endpoint; private readonly spawn: () => Endpoint; private next = 1; private dead = false;
  private readonly calls = new Map<number, { ok: (v: never) => void; no: (e: Error) => void; stream?: (s: 'stdout' | 'stderr', b: Uint8Array) => void }>();
  private readonly listeners = new Set<(e: MachineEvent) => void>(); display?: Extract<MachineEvent, { type: 'display' }>;
  boot_: { bootMs: number; instructions: number } = { bootMs: 0, instructions: 0 };
  constructor(spawn: () => Endpoint) {
    this.spawn = spawn; this.ep = spawn();
    this.ep.onMessage(((r: Reply) => {
      if ('event' in r) { if (r.event.type === 'display') this.display = r.event; for (const f of this.listeners) f(r.event); return; }
      const c = this.calls.get(r.id); if (!c) return; if ('stream' in r) { c.stream?.(r.stream, r.data); return; }
      this.calls.delete(r.id); if (r.ok) c.ok(r.value as never); else c.no(new SandboxError(r.code as ErrorCode, r.message));
    }) as (m: never) => void);
    this.ep.onLost((why) => this.end('fault', `the worker stopped: ${why}`));
  }
  private call<T>(method: string, args: unknown[] = [], stream?: (s: 'stdout' | 'stderr', b: Uint8Array) => void): Promise<T> { if (this.dead) return Promise.reject(new SandboxError('exited', 'the sandbox was killed')); const id = this.next++; return new Promise<T>((ok, no) => { this.calls.set(id, { ok: ok as (v: never) => void, no, stream }); this.ep.post({ id, method, args }); }); }
  /** Downloads, checks and compiles everything that `boot` needs with these options, and starts nothing. The start then has no download in it. */
  prepare(o: BootOptions = {}): Promise<void> { return this.call('prepare', [o]); }
  /** Boots, or restores when `from` is set. */
  async boot(o: BootOptions = {}): Promise<this> { this.boot_ = await this.call('boot', [o]); return this; }
  /** Cold restart with the same options. Snapshots are lost. */
  async reset(): Promise<void> { this.boot_ = await this.call('reset'); }
  /** Stops the VM and frees its worker. Always succeeds, even when the guest hangs. */
  kill(): void { this.end('killed', 'the sandbox was killed'); }
  private end(reason: 'killed' | 'fault', why: string): void { if (this.dead) return; this.dead = true; this.ep.close(); const all = [...this.calls.values()]; this.calls.clear(); for (const c of all) c.no(new SandboxError('exited', why)); for (const f of this.listeners) f({ type: 'exit', reason, message: why }); }
  on(f: (e: MachineEvent) => void): () => void { this.listeners.add(f); return () => this.listeners.delete(f); }
  /** Runs a shell command (string) or a program (array). A non-zero exit code is a result, not an error. */
  exec(cmd: string | string[], o: ExecOptions & ExecStreams = {}): Promise<ExecResult> { const { onStdout, onStderr, ...rest } = o, d = { stdout: new TextDecoder(), stderr: new TextDecoder() }, on = onStdout || onStderr ? (s: 'stdout' | 'stderr', b: Uint8Array) => (s === 'stdout' ? onStdout : onStderr)?.(d[s].decode(b, { stream: true })) : undefined; return this.call('exec', [cmd, rest, !!on], on); }
  readFile(path: string): Promise<Uint8Array<ArrayBuffer>> { return this.call('readFile', [path]); }
  async readText(path: string): Promise<string> { return new TextDecoder().decode(await this.readFile(path)); }
  writeFile(path: string, data: Uint8Array | string, mode?: number): Promise<void> { return this.call('writeFile', [path, data, mode]); }
  stat(path: string): Promise<FileInfo> { return this.call('stat', [path]); }
  list(path: string): Promise<DirEntry[]> { return this.call('list', [path]); }
  snapshot(label?: string): Promise<SnapshotInfo> { return this.call('snapshot', [label]); }
  snapshots(): Promise<SnapshotInfo[]> { return this.call('snapshots'); }
  deleteSnapshot(id: string): Promise<boolean> { return this.call('deleteSnapshot', [id]); }
  restore(id: string): Promise<{ restoreMs: number; pages: number }> { return this.call('restore', [id]); }
  exportSnapshot(id?: string): Promise<SnapshotImage> { return this.call('exportSnapshot', [id]); }
  /** An independent copy of this machine in a new worker. */
  async fork(id?: string): Promise<Sandbox> { const from = await this.exportSnapshot(id), s = new Sandbox(this.spawn); return s.boot({ from }).catch((e: unknown) => { s.kill(); throw e; }); }
  screenshot(region?: { x?: number; y?: number; width?: number; height?: number }): Promise<Uint8Array<ArrayBuffer>> { return this.call('screenshot', [region]); }
  observe(): Promise<Observation> { return this.call('observe'); }
  windows(): Promise<WindowInfo[]> { return this.call('windows'); }
  move(x: number, y: number): Promise<void> { return this.call('move', [x, y]); }
  click(x: number, y: number, o?: { button?: Button; count?: number }): Promise<void> { return this.call('click', [x, y, o]); }
  drag(from: { x: number; y: number }, to: { x: number; y: number }, button?: Button): Promise<void> { return this.call('drag', [from, to, button]); }
  scroll(x: number, y: number, notches: number): Promise<void> { return this.call('scroll', [x, y, notches]); }
  type(text: string): Promise<void> { return this.call('type', [text]); }
  key(combo: string): Promise<void> { return this.call('key', [combo]); }
  waitForIdle(o?: { quietMs?: number; timeoutMs?: number }): Promise<{ guestMs: number }> { return this.call('waitForIdle', [o]); }
  setClipboard(text: string): Promise<void> { return this.call('setClipboard', [text]); }
  getClipboard(): Promise<string> { return this.call('getClipboard'); }
  paste(text: string): Promise<void> { return this.call('paste', [text]); }
  streamSerial(f: (text: string) => void): () => void { const d = new TextDecoder(); return this.on((e) => { if (e.type === 'serial') f(d.decode(e.data, { stream: true })); }); }
  writeSerial(data: string): Promise<void> { return this.call('writeSerial', [data]); }
  serialTail(): Promise<string> { return this.call('serialTail'); }
  input(ev: Array<[number, number, number, number]>): void { if (!this.dead) this.ep.post({ id: 0, method: 'input', args: [ev] }); }
  stats(): Promise<Stats> { return this.call('stats'); }
  touchedChunks(): Promise<number[][]> { return this.call('touchedChunks'); }
}
