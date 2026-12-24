/** Client for scuba-agentd. Framing: u32 length, u8 type, u32 id, payload. */
import { SandboxError } from './errors.ts';

const T = { EXEC: 1, STDIN: 2, STDIN_EOF: 3, KILL: 4, READ: 5, WRITE: 6, DATA_IN: 7, STAT: 8, LIST: 9, SYNC: 10, PING: 11, STDOUT: 64, STDERR: 65, EXITED: 66, DATA: 67, OK: 68, ERR: 69, HELLO: 70 } as const;
export interface ExecOptions { cwd?: string; env?: Record<string, string>; timeoutMs?: number; stdin?: string | Uint8Array; uid?: number; maxOutputBytes?: number }
export interface ExecResult {
  exitCode: number; signal: number; stdout: string; stderr: string; timedOut: boolean;
  /** Guest time. */ durationMs: number;
  /** True when output passed `maxOutputBytes` and the rest was dropped. */ truncated: boolean;
}
export interface FileInfo { type: 'file' | 'dir' | 'link' | 'other'; size: number; mode: number; mtime: number }
export interface DirEntry { name: string; type: FileInfo['type']; size: number }
type Reply = { type: number; body: Uint8Array };
interface Pending { frames: (r: Reply) => void; reject: (e: Error) => void }
const enc = new TextEncoder(), dec = new TextDecoder(), MAX_FRAME = 1 << 20;
/** The largest file that `readFile` returns. */
export const MAX_FILE = 64 << 20;
const kv = (o: Array<[string, string | number | undefined]>) => {
  for (const [k, v] of o) if (typeof v === 'string' && v.includes('\0')) throw new SandboxError('invalid', `${k} contains a NUL byte`);
  return enc.encode(o.filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}\0`).join(''));
};
const parse = (b: Uint8Array) => Object.fromEntries(dec.decode(b).split('\0').filter(Boolean).map((s) => { const i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1)]; })) as Record<string, string>;
export const concat = (parts: Uint8Array[]): Uint8Array<ArrayBuffer> => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };

export class AgentClient {
  private buf: Uint8Array[] = []; private have = 0;
  /** Starts at a random number: a fork still runs the commands of its parent, and their answers must not match a new request. */
  private next = crypto.getRandomValues(new Uint32Array(1))[0]! >>> 1;
  private readonly pending = new Map<number, Pending>();
  private readonly send: (bytes: Uint8Array) => void;
  ready = false; private waiters: Array<() => void> = [];
  constructor(send: (bytes: Uint8Array) => void) { this.send = send; }
  get inflight(): number { return this.pending.size; }
  /** Part of a message has arrived. */
  get midFrame(): boolean { return this.have > 0; }

  receive(b: Uint8Array): void {
    this.buf.push(b); this.have += b.length;
    while (this.have >= 9) {
      if (this.buf[0]!.length < 9) this.buf = [concat(this.buf)];
      const h = this.buf[0]!, dv = new DataView(h.buffer, h.byteOffset), len = dv.getUint32(0, true), id = dv.getUint32(5, true);
      if (len > MAX_FRAME) { this.reset(new SandboxError('io', 'the guest agent sent a damaged message'), this.ready); return; }
      if (this.have < 9 + len) return;
      const all = this.buf.length > 1 ? concat(this.buf) : h, body = all.subarray(9, 9 + len), rest = all.subarray(9 + len);
      this.buf = rest.length ? [rest] : []; this.have = rest.length;
      if (h[4] === T.HELLO) { if (this.ready) this.forget(new SandboxError('agent-unavailable', 'the guest agent restarted')); this.ready = true; this.waiters.splice(0).forEach((f) => f()); } else this.pending.get(id)?.frames({ type: h[4]!, body });
    }
  }
  whenReady(): Promise<void> { return this.ready ? Promise.resolve() : new Promise((r) => this.waiters.push(r)); }
  /** Drop protocol state, for a snapshot restore or an exit. */
  reset(why: SandboxError, ready: boolean): void { this.buf = []; this.have = 0; this.ready = ready; this.forget(why); }
  private forget(why: SandboxError): void { const all = [...this.pending.values()]; this.pending.clear(); for (const p of all) p.reject(why); }
  /** Runs one request. `cancel` stops waiting for it, and stops its process. */
  track<R>(f: () => Promise<R>): { done: Promise<R>; cancel: (why: SandboxError) => void } {
    const id = this.next, done = f();
    return { done, cancel: (why) => { const p = this.pending.get(id); if (!p) return; this.pending.delete(id); p.reject(why); this.frame(T.KILL, id, new Uint8Array()); } };
  }

  private frame(type: number, id: number, body: Uint8Array): void { const f = new Uint8Array(9 + body.length), dv = new DataView(f.buffer); dv.setUint32(0, body.length, true); f[4] = type; dv.setUint32(5, id, true); f.set(body, 9); this.send(f); }
  private call<R>(type: number, body: Uint8Array, on: (r: Reply, done: (v: R) => void) => void, after?: (id: number) => void): Promise<R> {
    if (body.length > MAX_FRAME) return Promise.reject(new SandboxError('invalid', 'the command, its arguments and its environment are larger than 1 MiB'));
    const id = this.next++;
    return new Promise<R>((resolve, reject) => {
      const end = () => this.pending.delete(id);
      this.pending.set(id, { reject, frames: (r) => {
        if (r.type === T.ERR) { end(); const e = parse(r.body); reject(new SandboxError(e.errno === '2' ? 'not-found' : 'io', e.message ?? 'guest error')); } else on(r, (v) => { end(); resolve(v); });
      } });
      this.frame(type, id, body); after?.(id);
    });
  }
  private simple(type: number, body: Uint8Array): Promise<Uint8Array[]> { const d: Uint8Array[] = []; return this.call(type, body, (r, done) => { if (r.type === T.DATA) d.push(r.body.slice()); else done(d.length ? d : [r.body.slice()]); }); }

  exec(cmd: string | string[], o: ExecOptions = {}, onData?: (stream: 'stdout' | 'stderr', b: Uint8Array) => void): Promise<ExecResult> {
    const cap = o.maxOutputBytes ?? 1 << 20, out: Uint8Array[] = [], err: Uint8Array[] = []; let n = 0, truncated = false;
    const args: Array<[string, string | number | undefined]> = typeof cmd === 'string' ? [['cmd', cmd]] : cmd.map((a) => ['arg', a]);
    args.push(['cwd', o.cwd], ['timeout', o.timeoutMs ?? 30000], ['uid', o.uid]); for (const [k, v] of Object.entries(o.env ?? {})) args.push(['env', `${k}=${v}`]);
    return this.call<ExecResult>(T.EXEC, kv(args), (r, done) => {
      if (r.type === T.EXITED) { const e = parse(r.body); done({ exitCode: Number(e.code), signal: Number(e.signal), timedOut: e.timedout === '1', durationMs: Number(e.ms), stdout: dec.decode(concat(out)), stderr: dec.decode(concat(err)), truncated }); return; }
      const b = r.body.slice(); onData?.(r.type === T.STDOUT ? 'stdout' : 'stderr', b);
      const take = Math.max(0, Math.min(b.length, cap - n)); if (take < b.length) truncated = true; n += take; if (take) (r.type === T.STDOUT ? out : err).push(b.subarray(0, take));
    }, (id) => {
      const s = typeof o.stdin === 'string' ? enc.encode(o.stdin) : o.stdin; if (s) for (let i = 0; i < s.length; i += 32768) this.frame(T.STDIN, id, s.subarray(i, i + 32768));
      this.frame(T.STDIN_EOF, id, new Uint8Array());
    });
  }
  readFile(path: string): Promise<Uint8Array<ArrayBuffer>> {
    const d: Uint8Array[] = []; let n = 0;
    return this.call<Uint8Array<ArrayBuffer>>(T.READ, kv([['path', path], ['max', MAX_FILE]]), (r, done) => { if (r.type !== T.DATA) done(concat(d)); else { n += r.body.length; if (n > MAX_FILE) d.length = 0; else d.push(r.body.slice()); } })
      .then((b) => { if (n > MAX_FILE) throw new SandboxError('io', 'the file is larger than the limit of 64 MiB'); return b; });  // the guest stops at `max`. A guest that does not is stopped here
  }
  async writeFile(path: string, data: Uint8Array, mode?: number): Promise<void> {
    await this.call<void>(T.WRITE, kv([['path', path], ['size', data.length], ['mode', mode?.toString(8)], ['mkdirs', 1]]), (_r, done) => done(), (id) => { for (let i = 0; i < data.length; i += 32768) this.frame(T.DATA_IN, id, data.subarray(i, i + 32768)); });
  }
  async stat(path: string): Promise<FileInfo> { const s = parse((await this.simple(T.STAT, kv([['path', path]])))[0]!); return { type: s.type as FileInfo['type'], size: Number(s.size), mode: parseInt(s.mode!, 8), mtime: Number(s.mtime) }; }
  async list(path: string): Promise<DirEntry[]> { return (await this.simple(T.LIST, kv([['path', path]]))).filter((b) => b.length).map((b) => { const [type, size, name] = dec.decode(b).split('\0'); return { type: type as FileInfo['type'], size: Number(size), name: name! }; }).sort((a, b) => (a.name < b.name ? -1 : 1)); }
  /** Without a time the guest keeps its own. */
  async sync(timeUs: number | undefined, entropy: Uint8Array): Promise<void> { await this.simple(T.SYNC, kv([['time_us', timeUs && Math.round(timeUs)], ['entropy', [...entropy].map((b) => b.toString(16).padStart(2, '0')).join('')]])); }
  async ping(): Promise<void> { await this.simple(T.PING, new Uint8Array()); }
}
