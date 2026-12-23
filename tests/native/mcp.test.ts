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
    const t = ok(await call('exec', { command: 'sleep 9', timeout_ms: 200 })); assert.equal(t.timed_out, true); const cut = ok(await call('exec', { command: 'yes | head -c 5000', max_output_bytes: 100 })); assert.deepEqual([cut.stdout.length, cut.truncated], [100, true]);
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
test('older clients work through the initialize handshake', async () => {
  const c = new OldClient(me); await c.connect(new OldTransport({ command: bin, args: ['mcp'] })); assert.equal(c.getServerVersion()?.name, 'scuba-os'); assert.match(c.getInstructions() ?? '', /disposable/); await c.ping();
  const call = using(c as unknown as Caller); ok(await call('vm_create', { mode: 'shell' })); assert.equal(ok(await call('exec', { command: 'uname -m' })).stdout, 'riscv64\n'); await c.close();
});
