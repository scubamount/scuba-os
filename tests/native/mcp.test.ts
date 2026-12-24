/** The MCP server in the native binary, driven by the official MCP clients: the stateless protocol and the older handshake. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { Client as OldClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport as OldTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
const bin = process.env.SCUBA_BIN ?? fileURLToPath(new URL('../../native/target/release/scuba', import.meta.url)), me = { name: 'scuba-tests', version: '1.0.0' };
type Result = { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>; structuredContent?: Record<string, any>; isError?: boolean };
type Caller = { callTool(p: { name: string; arguments?: Record<string, unknown> }, o?: any, p2?: any): Promise<unknown>; listTools(): Promise<{ tools: Array<{ name: string; inputSchema: unknown }> }>; close(): Promise<void> };
const using = (c: Caller) => async (name: string, args: Record<string, unknown> = {}): Promise<Result> => (await c.callTool({ name, arguments: args })) as Result;
const ok = (r: Result) => { assert.ok(!r.isError, r.content[0]?.text); return r.structuredContent!; };
const png = (r: Result) => { const b = Buffer.from(r.content[0]!.data!, 'base64'); assert.equal(b.subarray(1, 4).toString(), 'PNG'); return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), bytes: b }; };

describe('current protocol', () => {
  let c: Client, call: ReturnType<typeof using>, port = 0; const hits: string[] = [];
  const web = createServer((q, s) => { hits.push(`${q.method} ${q.headers.host} ${q.url}`); if (q.url === '/big') s.end(Buffer.alloc(3 << 20, 'x')); else if (q.method === 'POST') { let n = 0; q.on('data', (d) => (n += d.length)).on('end', () => s.end(`got ${n}`)); } else s.end('hello from the host\n'); });
  before(async () => {
    await new Promise<void>((r) => web.listen(0, '127.0.0.1', r)); port = (web.address() as AddressInfo).port;
    c = new Client(me, { versionNegotiation: { mode: 'auto' } }); await c.connect(new StdioClientTransport({ command: bin, args: ['mcp', '--allow', `localhost:${port}`, '--allow', '*.example.com', '--max-vms', '4'] })); call = using(c as unknown as Caller);
  });
  after(async () => { await c.close(); web.close(); });

  test('lists tools in a fixed order with strict schemas', async () => { const { tools } = await c.listTools(); assert.deepEqual(tools.map((t) => t.name), ['vm_create', 'vm_list', 'vm_kill', 'vm_fork', 'exec', 'read_file', 'write_file', 'list_files', 'snapshot', 'restore', 'screenshot', 'act']); for (const t of tools) assert.equal((t.inputSchema as unknown as { additionalProperties: unknown }).additionalProperties, false); });
  test('explains what to do when there is no machine', async () => { const r = await call('exec', { command: 'ls' }); assert.ok(r.isError); assert.match(r.content[0]!.text!, /vm_create/); });
  test('runs commands and keeps their results apart', async () => {
    assert.equal(ok(await call('vm_create')).vm, 'vm-1');
    const r = ok(await call('exec', { command: 'echo out; echo err >&2; exit 7' })); assert.deepEqual([r.exit_code, r.stdout, r.stderr], [7, 'out\n', 'err\n']);
    assert.equal(ok(await call('exec', { command: ['printf', '%s|', 'a b', '$HOME'] })).stdout, 'a b|$HOME|'); assert.equal(ok(await call('exec', { command: 'cat; pwd; echo $V', stdin: 'in ', cwd: '/tmp', env: { V: 'é' } })).stdout, 'in /tmp\né\n');
    const t = ok(await call('exec', { command: 'sleep 9', timeout_ms: 200 })); assert.equal(t.timed_out, true); 
    const l = await Promise.all([1, 2, 3, 4, 5].map((i) => call('exec', { command: `sleep 0.${6 - i}; echo ${i}` }))); assert.deepEqual(l.map((r) => ok(r).stdout.trim()), ['1', '2', '3', '4', '5']);
  });
  test('files: text, binary, folders and clear errors', async () => {
    ok(await call('write_file', { path: '/root/a/b/x.sh', content: '#!/bin/sh\necho "ran ✓"\n', mode: '755' })); assert.equal(ok(await call('exec', { command: '/root/a/b/x.sh' })).stdout, 'ran ✓\n'); const raw = Buffer.from(Array.from({ length: 70_000 }, (_, i) => (i * 7) & 255));
    ok(await call('write_file', { path: '/root/a/raw', content: raw.toString('base64'), encoding: 'base64' })); const back = ok(await call('read_file', { path: '/root/a/raw' })); assert.equal(back.encoding, 'base64'); assert.deepEqual(Buffer.from(back.content, 'base64'), raw);
    assert.deepEqual(ok(await call('list_files', { path: '/root/a' })).entries, [{ name: 'b', type: 'dir', size: ok(await call('list_files', { path: '/root/a' })).entries[0].size }, { name: 'raw', type: 'file', size: 70_000 }]);
    const e = await call('read_file', { path: '/nope' }); assert.equal(e.structuredContent!.error.code, 'not-found'); assert.match((await call('read_file', { path: '/root/a/raw', max_bytes: 10 })).content[0]!.text!, /larger than the limit/);
  });
  test('refuses wrong arguments and does nothing', async () => {
    for (const [n, a, m] of [['exec', { command: 'ls', timeout: 3 }, /unknown argument "timeout"/], ['exec', {}, /"command" is missing/], ['act', { actions: [{ type: 'click', x: 5, y: 5 }, { type: 'click', x: 1500, y: 5 }] }, /outside the 1024x768 screen/], ['act', { actions: [{ type: 'type', text: 'é' }] }, /US keyboard/], ['restore', { snapshot: 'snap-99' }, /no snapshot/], ['exec', { vm: 'vm-9', command: 'ls' }, /Machines: vm-1/], ['vm_create', { ram_mib: 4096 }, /at most 512/]] as const) { const r = await call(n, a); assert.ok(r.isError, n); assert.match(r.content[0]!.text!, m); }
    await assert.rejects(c.callTool({ name: 'nope', arguments: {} }), /Unknown tool/);
  });
  test('sees the screen, and works with mouse and keyboard', async () => {
    const a = await call('screenshot'); assert.deepEqual([png(a).width, png(a).height], [1024, 768]); assert.deepEqual(a.structuredContent!.windows, []);
    const b = await call('act', { actions: [{ type: 'click', x: 18, y: 752 }, { type: 'wait_idle', quiet_ms: 200 }, { type: 'type', text: 'echo "Mixed CASE" > /tmp/t; mkdir /tmp/{a,b}\n' }, { type: 'wait_idle' }] }); assert.equal(b.structuredContent!.windows[0].title, 'st'); assert.ok(b.structuredContent!.windows[0].focused); assert.notDeepEqual(png(a).bytes, png(b).bytes);
    assert.equal(ok(await call('exec', { command: 'cat /tmp/t' })).stdout, 'Mixed CASE\n'); ok(await call('act', { actions: [{ type: 'paste', text: 'echo "ünï → ✓" > /tmp/p' }, { type: 'key', keys: 'Enter' }, { type: 'wait_idle' }], screenshot: false })); assert.equal(ok(await call('exec', { command: 'cat /tmp/p' })).stdout, 'ünï → ✓\n');
    assert.deepEqual([png(await call('screenshot', { region: { x: 10, y: 20, width: 64, height: 32 } })).width], [64]);
    const s = ok(await call('snapshot')); ok(await call('exec', { command: 'rm -rf /usr/*' })); const w = await call('screenshot'); assert.equal(png(w).width, 1024, 'a broken machine still shows its screen'); assert.deepEqual(w.structuredContent!.windows, []); assert.match(w.structuredContent!.windows_error, /scuba-windows|not found|No such file/i); ok(await call('restore', { snapshot: s.snapshot })); assert.equal((await call('screenshot')).structuredContent!.windows[0].title, 'st');
  });
  test('Delete works in the terminal, and the text after it stays', async () => {
    const key = (keys: string) => ({ type: 'key', keys }), type = (text: string) => ({ type: 'type', text });
    ok(await call('act', { actions: [type('echo abcXdef > /tmp/del'), key('Home'), ...Array(8).fill(key('Right')), key('Delete'), type('YZ'), { type: 'wait_idle' }, key('Enter'), { type: 'wait_idle' }], screenshot: false })); assert.equal(ok(await call('exec', { command: 'cat /tmp/del' })).stdout, 'abcYZdef\n');
  });
  test('snapshot, restore and fork keep machines apart', async () => {
    ok(await call('exec', { command: 'echo one > /root/f; (while :; do sleep 0.05; echo x >> /tmp/live; done) > /dev/null 2>&1 &' })); const s = ok(await call('snapshot', { label: 'one' })); ok(await call('exec', { command: 'echo two > /root/f; sync' }));
    const f = ok(await call('vm_fork', { vm: 'vm-1', snapshot: s.snapshot })); assert.equal(f.vm, 'vm-2'); assert.equal(ok(await call('exec', { vm: 'vm-2', command: 'cat /root/f' })).stdout, 'one\n'); assert.equal(ok(await call('exec', { vm: 'vm-1', command: 'cat /root/f' })).stdout, 'two\n');
    assert.match((await call('exec', { command: 'ls' })).content[0]!.text!, /vm-1, vm-2/); const r = ok(await call('restore', { vm: 'vm-1', snapshot: s.snapshot })); assert.ok(r.restore_ms < 200, `${r.restore_ms} ms`); assert.equal(ok(await call('exec', { vm: 'vm-1', command: 'cat /root/f' })).stdout, 'one\n');
    const n = async () => Number(ok(await call('exec', { vm: 'vm-1', command: 'wc -l < /tmp/live' })).stdout), x = await n(); await new Promise((r) => setTimeout(r, 300)); assert.ok((await n()) > x, 'the background program still runs after a restore');
    const ids = (v: string) => call('exec', { vm: v, command: 'head -c 8 /dev/urandom | od -An -tx1' }).then((r) => ok(r).stdout); assert.notEqual(await ids('vm-1'), await ids('vm-2')); ok(await call('vm_kill', { vm: 'vm-2' })); assert.equal(ok(await call('vm_list')).machines.length, 1);
  });
  test('a snapshot opens by its number or by its name, and the newest of one name counts', async () => {
    const vm = ok(await call('vm_create', { mode: 'shell' })).vm, sh = async (command: string, v = vm) => ok(await call('exec', { vm: v, command })).stdout, none = await call('restore', { vm, snapshot: 'baseline' }); assert.equal(none.structuredContent!.error.code, 'not-found'); assert.match(none.content[0]!.text!, /no snapshot "baseline".*has none yet/);
    await sh('echo a > /root/n'); const first = ok(await call('snapshot', { vm, label: 'baseline' })); await sh('echo b > /root/n'); ok(await call('snapshot', { vm, label: 'baseline' })); await sh('echo c > /root/n');
    const back = await call('restore', { vm, snapshot: 'baseline' }); assert.match(back.content[0]!.text!, /^restored snap-2 "baseline"\./, 'the answer names the one that it took'); assert.equal(ok(back).snapshot, 'snap-2'); assert.equal(await sh('cat /root/n'), 'b\n');
    const made = await call('vm_fork', { vm, snapshot: 'baseline' }), copy = ok(made).vm; assert.match(made.content[0]!.text!, new RegExp(`^${copy} is a running copy of ${vm} at snap-2 "baseline"\\.$`)); assert.equal(await sh('cat /root/n', copy), 'b\n'); await sh('echo x > /root/n', copy); ok(await call('restore', { vm: copy, snapshot: 'origin' })); assert.equal(await sh('cat /root/n', copy), 'b\n', 'a copy can go back to its start'); ok(await call('vm_kill', { vm: copy }));
    const no = await call('snapshot', { vm, label: 'snap-7' }); assert.equal(no.structuredContent!.error.code, 'invalid'); assert.match(no.content[0]!.text!, /"snap-7" looks like the number of a snapshot/); assert.match((await call('snapshot', { vm, label: 'x'.repeat(101) })).content[0]!.text!, /at most 100 characters/); ok(await call('restore', { vm, snapshot: first.snapshot })); assert.equal(await sh('cat /root/n'), 'a\n'); ok(await call('snapshot', { vm, label: 'snap-shot' })); ok(await call('snapshot', { vm }));
    const wrong = await call('restore', { vm, snapshot: 'base' }); assert.match(wrong.content[0]!.text!, /no snapshot "base".*Snapshots: snap-1 "baseline", snap-2 "baseline", snap-3 "snap-shot", snap-4$/); assert.ok((await call('restore', { vm, snapshot: '' })).isError, 'an empty name is not the snapshot without a name');
    for (let i = 5; i <= 25; i++) ok(await call('snapshot', { vm })); assert.match((await call('restore', { vm, snapshot: 'base' })).content[0]!.text!, /The newest 20 of 25: snap-6, .*snap-25$/); ok(await call('restore', { vm, snapshot: 'snap-1' })); ok(await call('vm_kill', { vm }));
  });
  test('a long output keeps its start and its end, and the errors have room of their own', async () => {
    const run = async (command: string, more = {}) => ok(await call('exec', { vm: 'vm-1', command, ...more })), gap = /\[scuba: (\d+) bytes left out here\]\n/, whole = (t: string) => { const m = gap.exec(t); return m ? Buffer.byteLength(t.replace(gap, '')) + Number(m[1]) : Buffer.byteLength(t); }, all = Array.from({ length: 40_000 }, (_, i) => `${i + 1}\n`).join('').length;
    const r = await call('exec', { vm: 'vm-1', command: 'seq 1 40000; echo "the reason" >&2; exit 3' }), d = ok(r); assert.deepEqual([d.exit_code, d.truncated, d.stderr], [3, true, 'the reason\n']); assert.match(d.stdout, /^1\n2\n3\n/); assert.match(d.stdout, /\n39999\n40000\n$/); assert.equal(whole(d.stdout), all); assert.equal(d.left_out_bytes, Number(gap.exec(d.stdout)![1])); assert.ok(d.stdout.length < 30_100 && d.stdout.length > 29_000, `${d.stdout.length}`); assert.match(r.content[0]!.text!, /^exit code 3, \d+ bytes of the output left out/);
    const lines = d.stdout.replace(gap, '').trim().split('\n').map(Number); assert.ok(lines.every((n: number, i: number) => !i || n > lines[i - 1]!), 'no line is cut in two');
    const both = await run('seq 1 40000; seq 1 40000 >&2'); for (const [t, least] of [[both.stdout, 21_000], [both.stderr, 7000]] as const) { assert.equal(whole(t), all); assert.ok(t.length > least, `${t.length}`); assert.match(t, /\n40000\n$/); } assert.ok(both.stdout.length + both.stderr.length < 30_200);
    const errors = await run('seq 1 40000 >&2; echo fine'); assert.equal(errors.stdout, 'fine\n'); assert.ok(errors.stderr.length > 29_000); assert.match(errors.stderr, /\n40000\n$/);
    const fits = await run("head -c 30000 /dev/zero | tr '\\0' x"); assert.deepEqual([fits.stdout.length, fits.truncated, 'left_out_bytes' in fits], [30_000, false, false]); const small = await run('yes | head -c 5000', { max_output_bytes: 100 }); assert.deepEqual([small.stdout.replace(gap, '').length, whole(small.stdout), small.truncated], [100, 5000, true]);
    const one = await run("yes é | tr -d '\\n' | head -c 90000"); assert.doesNotMatch(one.stdout, /\ufffd/, 'no letter is cut in two'); assert.equal(whole(one.stdout.replace('\n[scuba', '[scuba')), 90_000);
  });
  test('a virtual clock skips the waiting, and the time limit counts real time', async () => {
    const made = ok(await call('vm_create', { mode: 'shell', clock: 'virtual' })), vm = made.vm; assert.equal(made.clock, 'virtual'); const run = async (command: string, more = {}, v = vm) => ok(await call('exec', { vm: v, command, ...more }));
    const t = performance.now(), hour = await run('a=$(date +%s); sleep 3600; echo $(($(date +%s) - a))'); assert.match(hour.stdout, /^360[01]\n$/); assert.equal(hour.timed_out, false); assert.ok(hour.duration_ms >= 3_600_000); assert.ok(performance.now() - t < 15_000, 'an hour is over in a moment');
    for (const command of ['echo before; while :; do :; done', 'echo before; while :; do sleep 1000; done', 'echo before; mkfifo /tmp/p; cat /tmp/p']) { const a = performance.now(), r = await run(command, { timeout_ms: 700 }), ms = performance.now() - a; assert.deepEqual([r.timed_out, r.stdout], [true, 'before\n'], command); assert.ok(ms > 650 && ms < 6000, `${command}: ${ms} ms`); await run('rm -f /tmp/p'); }
    const up = async (v = vm) => Number((await run("cut -d' ' -f1 /proc/uptime", {}, v)).stdout), a = await up(); await new Promise((r) => setTimeout(r, 1500)); assert.ok((await up()) - a < 1, 'it stands still between two calls');
    const copy = ok(await call('vm_fork', { vm })); assert.equal(copy.clock, 'virtual'); assert.match((await run('sleep 600; echo done', {}, copy.vm)).stdout, /done/); ok(await call('vm_kill', { vm: copy.vm })); ok(await call('vm_kill', { vm }));
    const no = await call('vm_create', { mode: 'shell', clock: 'virtual', network: [`localhost:${port}`] }); assert.equal(no.structuredContent!.error.code, 'invalid'); assert.match(no.content[0]!.text!, /network/); assert.ok((await call('vm_create', { clock: 'fast' })).isError); assert.equal('clock' in ok(await call('vm_list')).machines[0], false, 'a machine with a normal clock does not mention it');
  });
  test('a virtual clock goes back with a snapshot, and a copy has the time of its parent', async () => {
    const vm = ok(await call('vm_create', { mode: 'shell', clock: 'virtual' })).vm, sh = async (command: string, v = vm) => ok(await call('exec', { vm: v, command })).stdout.trim(), day = async (v = vm) => Number(await sh('date +%s', v));
    await sh('sleep 82800'); const then = await day(); assert.ok(then - Date.now() / 1000 > 82_000); ok(await call('snapshot', { vm, label: '23 hours' })); await sh('sleep 7200'); assert.ok((await day()) - then >= 7200);
    ok(await call('restore', { vm, snapshot: '23 hours' })); assert.ok(Math.abs((await day()) - then) <= 1, `${(await day()) - then} s off after a restore`); const copy = ok(await call('vm_fork', { vm, snapshot: '23 hours' })).vm; assert.ok(Math.abs((await day(copy)) - then) <= 1, `${(await day(copy)) - then} s off in a copy`);
    const id = 'head -c 8 /dev/urandom | od -An -tx1'; assert.notEqual(await sh(id), await sh(id, copy), 'they still draw different numbers'); for (const v of [vm, copy]) ok(await call('vm_kill', { vm: v }));
    const s = ok(await call('snapshot', { vm: 'vm-1' })); await new Promise((r) => setTimeout(r, 2500)); ok(await call('restore', { vm: 'vm-1', snapshot: s.snapshot })); assert.ok(Math.abs((await day('vm-1')) - Date.now() / 1000) < 2, 'a normal clock shows the time of this computer after a restore');
  });
  test('a big input costs a virtual clock no time', async () => {
    const vm = ok(await call('vm_create', { mode: 'shell', clock: 'virtual' })).vm, up = async () => Number(ok(await call('exec', { vm, command: "cut -d' ' -f1 /proc/uptime" })).stdout), r = ok(await call('exec', { vm, command: 'timeout 5 wc -c', stdin: 'x'.repeat(600_000) })); assert.equal(r.stdout, '600000\n', 'the time limit of five seconds inside is enough'); assert.ok(r.duration_ms < 2000, `${r.duration_ms} ms inside`);
    const a = await up(); ok(await call('write_file', { vm, path: '/tmp/big', content: 'x'.repeat(3 << 20) })); const b = await up(); assert.ok(b - a < 2, `a file of 3 MB took ${(b - a).toFixed(1)} s inside`); ok(await call('vm_kill', { vm }));
  });
  test('on a virtual clock, a quiet screen is quiet and a new window is on the next picture', async () => {
    const vm = ok(await call('vm_create', { clock: 'virtual' })).vm, sh = async (command: string) => ok(await call('exec', { vm, command })).stdout.trim(), idle = async (quiet_ms: number) => ok(await call('act', { vm, actions: [{ type: 'wait_idle', quiet_ms }], screenshot: false }));
    const count = async () => { await sh(`pkill st; rm -f /tmp/n; st -g 20x3 -T count sh -c 'for i in $(seq 1 9); do printf "\\r%s" $i; echo $i > /tmp/n; sleep 0.5; done; printf "\\rDONE"; echo DONE > /tmp/n; sleep 99999' > /dev/null 2>&1 &`); await sh('while [ ! -e /tmp/n ]; do sleep 0.02; done'); };
    for (let i = 0; i < 6; i++) { await count(); await idle(700); assert.equal(await sh('cat /tmp/n'), 'DONE', 'a number each half second is never quiet for 0.7 s'); } await count(); await idle(200); assert.notEqual(await sh('cat /tmp/n'), 'DONE', 'but it is quiet between two numbers');
    await sh('pkill st; xfw > /dev/null 2>&1 &'); assert.deepEqual(ok(await call('screenshot', { vm })).windows.map((w: { title: string }) => w.title), ['untitled']); ok(await call('vm_kill', { vm }));
  });
  test('an action on a virtual clock takes its own time and no more', async () => {
    const vm = ok(await call('vm_create', { clock: 'virtual' })).vm, sh = async (command: string) => ok(await call('exec', { vm, command })).stdout.trim(), up = async () => Math.round(100 * Number(await sh("cut -d' ' -f1 /proc/uptime"))), act = (...actions: object[]) => call('act', { vm, actions, screenshot: false }).then(ok);  // hundredths of a second as whole numbers, because 1.16 - 0.16 is less than 1 here
    let a = await up(); await act({ type: 'wait', ms: 1000 }); let b = await up(); assert.ok(b - a >= 100 && b - a < 200, `a wait of one second took ${(b - a) / 100} s`); await act({ type: 'click', x: 18, y: 752 }); a = await up(); assert.ok(a - b < 100, `a click took ${(a - b) / 100} s`);
    await act({ type: 'wait', ms: 1500 }, { type: 'type', text: 'clear; echo alpha beta\n' }, { type: 'wait', ms: 500 }); const w = ok(await call('screenshot', { vm })).windows[0]; assert.equal(w.title, 'st'); await act({ type: 'click', x: w.x + 60, y: w.y + 12, count: 2 }, { type: 'wait', ms: 300 }); assert.equal(await sh('xclip -o -selection primary'), 'beta', 'two quick clicks take a word');
    await sh('(while :; do :; done) > /dev/null 2>&1 &'); a = await up(); await act({ type: 'wait', ms: 4000 }); b = await up(); assert.ok(b - a >= 400 && b - a < 600, `with a busy program: ${(b - a) / 100} s`); ok(await call('vm_kill', { vm }));
    const bare = ok(await call('vm_create', { mode: 'shell', clock: 'virtual' })).vm, t = performance.now(); ok(await call('act', { vm: bare, actions: [{ type: 'wait', ms: 1000 }], screenshot: false })); assert.ok(performance.now() - t < 3000, 'also where no timer is set'); ok(await call('vm_kill', { vm: bare }));
  });
  test('a fork does not take answers to the commands of its parent, and a snapshot during a transfer is whole', async () => {
    const p = call('exec', { vm: 'vm-1', command: 'sleep 0.6; echo parent; exit 42' }), w = call('write_file', { vm: 'vm-1', path: '/tmp/big', content: 'x'.repeat(3 << 20) }); const f = ok(await call('vm_fork', { vm: 'vm-1' })).vm;
    const r = ok(await call('exec', { vm: f, command: 'sleep 1; echo child' })); assert.deepEqual([r.exit_code, r.stdout], [0, 'child\n']); assert.equal(ok(await p).stdout, 'parent\n'); ok(await w); assert.equal(ok(await call('exec', { vm: 'vm-1', command: 'wc -c < /tmp/big' })).stdout.trim(), String(3 << 20)); ok(await call('vm_kill', { vm: f }));
  });
  test('pipes are refused as files, and do not stop the agent', async () => { ok(await call('exec', { command: 'mkfifo /tmp/pipe' })); for (const [n, a] of [['read_file', {}], ['write_file', { content: 'x' }]] as const) assert.match((await call(n, { path: '/tmp/pipe', ...a })).content[0]!.text!, /Not a regular file/); assert.equal(ok(await call('exec', { command: 'echo alive' })).stdout, 'alive\n'); });
  test('a cancelled command stops in the machine', async () => {
    const stop = new AbortController(), p = c.callTool({ name: 'exec', arguments: { command: 'sleep 77' } }, { signal: stop.signal }); await new Promise((r) => setTimeout(r, 300)); assert.match(ok(await call('exec', { command: 'ps' })).stdout, /sleep 77/); stop.abort(); await assert.rejects(p); await new Promise((r) => setTimeout(r, 300)); assert.doesNotMatch(ok(await call('exec', { command: 'ps' })).stdout, /sleep 77/);
  });
  test('a machine has no network by default, and only listed hosts when it asks', async () => {
    assert.equal(ok(await call('exec', { command: 'ls /sys/class/net' })).stdout, 'lo\n'); const no = await call('vm_create', { network: ['evil.test'] }); assert.equal(no.structuredContent!.error.code, 'not-allowed');
    const vm = ok(await call('vm_create', { mode: 'shell', network: [`localhost:${port}`] })).vm, sh = async (command: string) => ok(await call('exec', { vm, command, timeout_ms: 20_000 }));
    assert.equal((await sh(`wget -qO- http://$(nslookup localhost 10.0.2.3 | awk '/^Address/{a=$NF} END{print a}'):${port}/a`)).stdout, 'hello from the host\n'); const ip = (await sh("nslookup localhost 10.0.2.3 | awk '/^Address/{a=$NF} END{print a}'")).stdout.trim(); assert.match(ip, /^198\.18\./);
    assert.equal((await sh(`wget -qO- http://${ip}:${port}/big | wc -c`)).stdout.trim(), String(3 << 20)); assert.equal((await sh(`(printf 'POST /up HTTP/1.1\\r\\nHost: x\\r\\nConnection: close\\r\\nContent-Length: 2000000\\r\\n\\r\\n'; head -c 2000000 /dev/zero) | nc ${ip} ${port} | tail -n 1`)).stdout.replace(/^.*(got \d+).*$/s, '$1'), 'got 2000000'); assert.equal((await sh(`for i in 1 2 3 4 5 6 7 8; do wget -qO- http://${ip}:${port}/$i & done; wait`)).stdout.split('\n').length, 9);
    const before = hits.length; for (const bad of [`http://127.0.0.1:${port}/x`, `http://10.0.2.2:${port}/x`, `http://${ip}:${port === 80 ? 81 : 80}/x`, 'http://evil.test/x', 'http://1.1.1.1/x']) assert.notEqual((await sh(`wget -T 3 -qO- ${bad}`)).exit_code, 0, bad); assert.equal(hits.length, before); ok(await call('vm_kill', { vm }));
  });
  test('limits the number of machines, and survives a machine that stops', async () => {
    const l = await Promise.all([1, 2, 3].map(() => call('vm_create', { mode: 'shell' }))); l.forEach(ok); assert.equal((await call('vm_create', { mode: 'shell' })).structuredContent!.error.code, 'busy'); const v = l[0]!.structuredContent!.vm; await call('exec', { vm: v, command: 'poweroff -f', timeout_ms: 3000 }); const r = await call('exec', { vm: v, command: 'ls' }); assert.equal(r.structuredContent!.error.code, 'exited'); assert.match(r.content[0]!.text!, /poweroff/);
    for (const x of l) ok(await call('vm_kill', { vm: x.structuredContent!.vm })); assert.equal(ok(await call('exec', { vm: 'vm-1', command: 'echo fine' })).stdout, 'fine\n');
  });
});
test('a server that skips the waiting for every machine says so', async () => {
  const c = new OldClient(me); await c.connect(new OldTransport({ command: bin, args: ['mcp', '--clock', 'virtual', '--allow', 'example.com'] })); const call = using(c as unknown as Caller), clock = async (o: OldClient) => ((await o.listTools()).tools.find((t) => t.name === 'vm_create')!.inputSchema.properties!.clock as { description: string }).description;
  assert.match(await clock(c), /^Default: virtual\./); const made = await call('vm_create', { mode: 'shell' }); assert.equal(ok(made).clock, 'virtual'); assert.match(made.content[0]!.text!, /Its clock skips all waiting\.$/); const no = await call('vm_create', { mode: 'shell', network: ['example.com'] }); assert.match(no.content[0]!.text!, /has no network.*set clock to wall/);
  const wall = ok(await call('vm_create', { mode: 'shell', clock: 'wall', network: ['example.com'] })); assert.equal(wall.network.length, 1); assert.equal('clock' in wall, false, 'an agent can still ask for a normal clock'); await c.close(); const d = new OldClient(me); await d.connect(new OldTransport({ command: bin, args: ['mcp'] })); assert.match(await clock(d), /^Default: wall\./); await d.close();
});
test('older clients work through the initialize handshake', async () => {
  const c = new OldClient(me); await c.connect(new OldTransport({ command: bin, args: ['mcp'] })); assert.equal(c.getServerVersion()?.name, 'scuba-os'); assert.match(c.getInstructions() ?? '', /disposable/); await c.ping();
  const call = using(c as unknown as Caller); ok(await call('vm_create', { mode: 'shell' })); assert.equal(ok(await call('exec', { command: 'uname -m' })).stdout, 'riscv64\n'); await c.close();
});
