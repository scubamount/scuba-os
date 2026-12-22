/**
 * Measures real machines, one at a time. Usage: bench.ts [--hosts native,node,chromium,firefox,webkit] [--runs 5] [--write]
 * --write puts the results into docs/BENCHMARKS.md. Close other programs first: a busy computer gives slower numbers.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, loadavg, platform, release, totalmem } from 'node:os';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { Browser, BrowserType } from '@playwright/test';
import { launch } from '../../web/src/node.ts';
import type { Screen } from '../../web/src/browser.ts';
import type { Sandbox } from '../../web/src/sandbox.ts';
declare global { interface Window { scuba?: Sandbox; scubaScreen?: Screen } }

const { values: arg } = parseArgs({ options: { hosts: { type: 'string', default: 'native,node,chromium,firefox,webkit' }, runs: { type: 'string', default: '5' }, write: { type: 'boolean', default: false } } });
const runs = Number(arg.runs), root = new URL('../../', import.meta.url).pathname.replaceAll('%20', ' '), bin = process.env.SCUBA_BIN ?? `${root}native/target/release/scuba`;
process.env.PLAYWRIGHT_BROWSERS_PATH ??= `${root}build/browsers`;
/** Integer code, no disk and no screen: a shell loop, and a hash of 24 MiB. */
const WORK = { loop: 'i=0; while [ $i -lt 150000 ]; do i=$((i+1)); done', hash: 'dd if=/dev/zero bs=1M count=24 2>/dev/null | sha256sum' };
type Row = Record<string, number[]>;
const table: Record<string, Row> = {}, notes: Record<string, string> = {};
const add = (host: string, name: string, ...v: number[]) => { ((table[host] ??= {})[name] ??= []).push(...v.filter(Number.isFinite)); };
const at = (v: number[], q: number) => { const s = [...v].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]!; };
const timed = async <T>(f: () => Promise<T>): Promise<[number, T]> => { const a = performance.now(), r = await f(); return [performance.now() - a, r]; };
const N = { shell: 'Boot to a shell, ms', desktop: 'Boot to the desktop, ms', page: 'Page open to desktop, empty cache, ms', cli: '`scuba run true`, start to exit, ms', snap: 'Snapshot, ms', restore: 'Restore, ms', loop: 'Shell loop, million instructions/s', hash: 'SHA-256, million instructions/s', mouse: 'Pointer event to drawn frame, ms', key: 'Key to character in the terminal, ms', fps: 'Full-screen changes, frames/s', mem: 'Memory of the largest process with a desktop, MB' };
/** The same guest runs the same code on each host, so Node's exact count also serves the native host, which reports only time. */
const count: Partial<Record<keyof typeof WORK, number>> = {};

/** Resident memory of the largest matching process. */
const largest = (re: RegExp) => Math.max(...execFileSync('ps', ['-axo', 'rss=,command='], { encoding: 'utf8' }).split('\n').filter((l) => re.test(l)).map((l) => (parseInt(l, 10) * 1024) / 1e6));

async function node(): Promise<void> {
  for (let i = 0; i < runs; i++) {
    const s = await launch({ mode: 'shell' }); add('node', N.shell, s.boot_.bootMs);
    for (const k of ['loop', 'hash'] as const) { const a = (await s.stats()).instructions, r = await s.exec(WORK[k]), n = (await s.stats()).instructions - a; count[k] = n; add('node', N[k], n / r.durationMs / 1000); }
    s.kill(); const d = await launch({ mode: 'desktop' }); add('node', N.desktop, d.boot_.bootMs); const [t, id] = await timed(() => d.snapshot()); add('node', N.snap, t);
    await d.exec('head -c 8000000 /dev/urandom > /tmp/x'); add('node', N.restore, (await timed(() => d.restore(id.id)))[0]); d.kill();
  }
}
async function native(): Promise<void> {
  if (!count.loop) { const s = await launch({ mode: 'shell' }); for (const k of ['loop', 'hash'] as const) { const a = (await s.stats()).instructions; await s.exec(WORK[k]); count[k] = (await s.stats()).instructions - a; } s.kill(); }
  const c = new Client({ name: 'bench', version: '1' }), tr = new StdioClientTransport({ command: bin, args: ['mcp', '--dist', `${root}dist`] }); await c.connect(tr);
  const call = async (name: string, a: object) => { const r = await c.callTool({ name, arguments: a as Record<string, unknown> }); if (r.isError) throw new Error(JSON.stringify(r.content)); return r.structuredContent as Record<string, number & string>; };
  for (let i = 0; i < runs; i++) {
    add('native', N.cli, (await timed(async () => { execFileSync(bin, ['run', '--dist', `${root}dist`, 'true']); }))[0]);
    const s = await call('vm_create', { mode: 'shell' }); add('native', N.shell, s.boot_ms!); for (const k of ['loop', 'hash'] as const) add('native', N[k], count[k]! / (await call('exec', { vm: s.vm, command: WORK[k] })).duration_ms! / 1000); await call('vm_kill', { vm: s.vm });
    const d = await call('vm_create', { mode: 'desktop' }); add('native', N.desktop, d.boot_ms!); add('native', N.mem, largest(/\/scuba vm\b/)); const [t, snap] = await timed(() => call('snapshot', { vm: d.vm })); add('native', N.snap, t);
    await call('exec', { vm: d.vm, command: 'head -c 8000000 /dev/urandom > /tmp/x' }); add('native', N.restore, (await timed(() => call('restore', { vm: d.vm, snapshot: snap.snapshot })))[0]); await call('vm_kill', { vm: d.vm });
  }
  await c.close();
}
async function browser(name: string, type: BrowserType, url: string): Promise<void> {
  const b: Browser = await type.launch(); notes[name] = `${name} ${b.version()}`;
  for (let i = 0; i < runs; i++) {
    const cx = await b.newContext({ viewport: { width: 1280, height: 844 } }), p = await cx.newPage();
    add(name, N.page, (await timed(async () => { await p.goto(`${url}?size=1024x768&report`); await p.waitForSelector('html[data-ready]', { state: 'attached', timeout: 60_000 }); }))[0]); add(name, N.mem, largest(new RegExp(`/build/browsers/${name}`)));
    const r = await p.evaluate(async (WORK) => {
      const vm = window.scuba!, screen = window.scubaScreen!, wait = (ms: number) => new Promise((f) => setTimeout(f, ms)), out: Record<string, number[]> = { desktop: [vm.boot_.bootMs] }, now = () => performance.timeOrigin + performance.now();
      const time = async (f: () => Promise<unknown>) => { const a = performance.now(); await f(); return performance.now() - a; };
      /** From the input call to the first later frame. Times out instead of guessing. */
      const latency = async (act: () => void) => { const a = now(); const t = await new Promise<number>((f) => { const stop = setTimeout(() => f(NaN), 1000); screen.onFrame = (at) => { if (at >= a) { clearTimeout(stop); f(at); } }; act(); }); delete screen.onFrame; return t - a; };
      await vm.waitForIdle({ quietMs: 300 }); out.mouse = []; for (let k = 0; k < 40; k++) { await wait(30 + (k * 7) % 17); out.mouse.push(await latency(() => vm.input([[1, 3, 0, 9000 + k * 300], [1, 3, 1, 9000 + k * 200]]))); }
      await vm.click(16, 752); for (let k = 0; k < 200 && !(await vm.windows()).some((w) => w.focused && w.title === 'st'); k++) await wait(20); await vm.waitForIdle({ quietMs: 300 });
      out.key = []; for (let k = 0; k < 30; k++) { await wait(40 + (k * 7) % 17); out.key.push(await latency(() => vm.input([[0, 1, 30, 1]]))); vm.input([[0, 1, 30, 0]]); } await vm.key('ctrl+u');
      const id = await (async () => { let s = ''; out.snap = [await time(async () => { s = (await vm.snapshot()).id; })]; return s; })(); await vm.exec('head -c 8000000 /dev/urandom > /tmp/x'); out.restore = [await time(() => vm.restore(id))];
      await vm.exec('head -c 3145728 /dev/urandom > /tmp/a; head -c 3145728 /dev/urandom > /tmp/b; (while :; do cat /tmp/a > /dev/fb0; cat /tmp/b > /dev/fb0; done) >/dev/null 2>&1 & echo $! > /tmp/pid'); await wait(200);
      let n = 0; screen.onFrame = () => { n++; }; const a = performance.now(); await wait(1500); out.fps = [(n * 1000) / (performance.now() - a)]; delete screen.onFrame; await vm.exec('kill $(cat /tmp/pid)');
      vm.kill(); const { launch } = await import(new URL('app/scuba.js', location.href).href) as typeof import('../../web/src/browser.ts'), s = await launch({ mode: 'shell' }); out.shell = [s.boot_.bootMs];
      for (const k of ['loop', 'hash'] as const) { const c = (await s.stats()).instructions, e = await s.exec(WORK[k]); out[k] = [((await s.stats()).instructions - c) / e.durationMs / 1000]; } s.kill(); return out;
    }, WORK);
    for (const [k, v] of Object.entries(r)) add(name, N[k as keyof typeof N], ...v); await cx.close();
  }
  await b.close();
}

const hosts = arg.hosts!.split(','), before = loadavg()[0]!; if (hosts.includes('node')) await node(); if (hosts.includes('native')) await native();
const web = hosts.filter((h) => h !== 'node' && h !== 'native');
if (web.length) {
  const pw = await import('@playwright/test'), port = 8177, srv = spawn(bin, ['serve', '--dist', `${root}dist`, '--listen', `127.0.0.1:${port}`], { stdio: 'ignore' }), url = `http://localhost:${port}/`;
  try { for (let i = 0; ; i++) { if (await fetch(url).then((r) => r.ok, () => false)) break; if (i > 100) throw new Error('scuba serve did not start'); await new Promise((r) => setTimeout(r, 50)); } for (const h of web) await browser(h, pw[h as 'chromium'], url); } finally { srv.kill(); }
}
const order = ['native', 'node', 'chromium', 'firefox', 'webkit'].filter((h) => table[h]), f = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)), title: Record<string, string> = { native: '`scuba` binary', node: 'Node', chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' };
const cell = (v?: number[]) => (!v?.length ? 'not measured' : v.length === 1 ? f(v[0]!) : `**${f(at(v, 0.5))}** (${f(at(v, 0))} to ${f(at(v, 0.999))})`);
const lines = [`| | ${order.map((h) => title[h]).join(' | ')} |`, `|---|${order.map(() => '---').join('|')}|`, ...Object.values(N).filter((n) => order.some((h) => table[h]![n])).map((n) => `| ${n} | ${order.map((h) => cell(table[h]![n])).join(' | ')} |`)];
const env = [`- Date: ${new Date().toLocaleDateString('sv')}. Runs for each host: ${runs}.`, `- Computer: ${cpus()[0]!.model}, ${Math.round(totalmem() / 2 ** 30)} GB, ${platform()} ${release()} ${arch()}. Load average before the run: ${before.toFixed(1)}.`, `- Hosts: ${[`node ${process.versions.node}`, ...Object.values(notes)].join(', ')}.`];
const text = `${env.join('\n')}\n\n${lines.join('\n')}\n`; console.log(text); mkdirSync(`${root}build`, { recursive: true }); writeFileSync(`${root}build/bench.json`, JSON.stringify({ env, table }, null, 1));
if (arg.write) { const p = `${root}docs/BENCHMARKS.md`, s = readFileSync(p, 'utf8'); writeFileSync(p, s.replace(/(<!-- results -->\n)[\s\S]*?(<!-- end -->)/, (_, a: string, b: string) => `${a}${text}${b}`)); }
process.exit(0);
