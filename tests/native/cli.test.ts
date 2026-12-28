/** The command line, the process sandbox and the static server of the native binary. */
import assert from 'node:assert/strict';
import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
const bin = process.env.SCUBA_BIN ?? fileURLToPath(new URL('../../native/target/release/scuba', import.meta.url)), run = (args: string[], input = '') => {
  // The input is a file: about 1 in 1000 times, spawnSync on macOS 27 does not end a large `input`, whatever the program is.
  const dir = mkdtempSync(join(tmpdir(), 'scuba-in-')); writeFileSync(join(dir, 'in'), input); const fd = openSync(join(dir, 'in'), 'r');
  try { const r = spawnSync(bin, args, { stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', timeout: 50_000 }); return { code: r.status, out: r.stdout, err: r.stderr }; } finally { closeSync(fd); rmSync(dir, { recursive: true }); }
};

test('run passes on output, exit codes, input and files', () => {
  assert.deepEqual(run(['run', 'echo out; echo err >&2; exit 5']), { code: 5, out: 'out\n', err: 'err\n' }); assert.equal(run(['run', '--stdin', 'wc -c'], 'x'.repeat(100_000)).out.trim(), '100000'); assert.equal(run(['run', '--', 'printf', '%s|', 'a b', '*']).out, 'a b|*|');
  const f = join(mkdtempSync(join(tmpdir(), 'scuba-')), 'job.sh'); writeFileSync(f, 'echo "job $1"'); assert.equal(run(['run', '--put', `${f}:/tmp/job.sh`, 'sh /tmp/job.sh 7']).out, 'job 7\n'); assert.equal(run(['run', '--timeout', '1', 'sleep 20']).code, 124); assert.equal(run(['run', 'kill -9 $$']).code, 137);
});
test('each run starts with the current time, fresh randomness and no files from the last run', () => {
  const ids = new Set(), samples = new Set();
  for (let i = 0; i < 4; i++) {
    const start = Date.now(), r = run(['run', 'test ! -e /tmp/previous || exit 1; touch /tmp/previous; date +%s; cat /proc/sys/kernel/random/boot_id; head -c 32 /dev/urandom | od -An -tx1']);
    assert.equal(r.code, 0, r.err);
    const [seconds, id, ...bytes] = r.out.trim().split('\n');
    assert.ok(Number(seconds) >= Math.floor(start / 1000) - 1 && Number(seconds) <= Math.ceil(Date.now() / 1000));
    assert.match(id!, /^[0-9a-f-]{36}$/);
    const sample = bytes.join('').replace(/\s/g, '');
    assert.match(sample, /^[0-9a-f]{64}$/);
    ids.add(id); samples.add(sample);
  }
  assert.equal(ids.size, 4); assert.equal(samples.size, 4);
});
test('run can skip the waiting', () => { const t = performance.now(); assert.deepEqual(run(['run', '--clock', 'virtual', 'sleep 3600; echo done']), { code: 0, out: 'done\n', err: '' }); assert.ok(performance.now() - t < 20_000); assert.equal(run(['run', '--clock', 'virtual', '--timeout', '1', 'while :; do sleep 9; done']).code, 124); });
test('bad options stop with a clear message', () => { for (const [a, m] of [[['run', '--clock', 'fast', 'ls'], /wall or virtual/], [['run', '--clock', 'virtual', '--allow', 'example.com', 'ls'], /no network/], [['shell', '--clock', 'virtual'], /run and mcp/], [['run'], /say what to run/], [['nope'], /unknown command/], [['run', '--ram', '9', 'ls'], /32 to 512/], [['run', '--allow', 'http://x', 'ls'], /bad port|bad host/], [['run', '--frob', 'ls'], /unknown option/], [['run', '--dist', '/nope', 'ls'], /manifest/]] as const) { const r = run([...a]); assert.equal(r.code, 125, a.join(' ')); assert.match(r.err, m); } });
test('the console works through a pipe', () => assert.match(run(['shell'], 'echo $((6*7)) > /tmp/a; cat /tmp/a; poweroff -f\n').out, /\n42\r?\n/));

const frame = (j: unknown) => { const b = Buffer.from(JSON.stringify(j)), h = Buffer.alloc(8); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); };
/** The machine process ends when its input closes, so the input stays open until the answer is here. */
const probe = (os_sandbox: boolean) => new Promise<string[]>((ok, no) => { const p = spawn(bin, ['vm'], { stdio: ['pipe', 'pipe', 'inherit'] }); let b = Buffer.alloc(0); p.stdout.on('data', (d: Buffer) => { b = Buffer.concat([b, d]); }).on('close', () => { try { ok(JSON.parse(b.subarray(8).toString()).leaks); } catch (e) { no(e as Error); } }); p.stdin.write(frame({ mode: 'shell', dist: fileURLToPath(new URL('../../dist', import.meta.url)), probe: true, os_sandbox })); });
// On one processor, the sandbox used to close before the input thread had started, and glibc then stopped the process.
test('a machine starts on a computer with one processor', { skip: process.platform !== 'linux' && 'needs taskset' }, () => { for (let i = 0; i < 10; i++) { const r = spawnSync('taskset', ['-c', '0', bin, 'run', 'echo', 'up'], { encoding: 'utf8', timeout: 20_000 }); assert.equal(r.stdout, 'up\n', r.stderr); } });
test('the machine process cannot use files, network or programs', async () => { assert.deepEqual(await probe(true), []); assert.deepEqual(await probe(false), ['read a file', 'write a file', 'open a server socket', 'reach the network', 'start a program'], 'the probe itself must be able to fail'); });

describe('serve', () => {
  let p: ChildProcess, base = '', port = 0;
  before(async () => { p = spawn(bin, ['serve', '--listen', '127.0.0.1:0', '--allow', 'example.com', '--origin', 'https://app.example.com'], { stdio: ['ignore', 'pipe', 'ignore'] }); base = await new Promise((r) => p.stdout!.once('data', (d) => r(String(d).split('\n')[0]!))); port = Number(new URL(base).port); });
  after(() => { p.kill(); });
  test('sends the policy headers, caches hashed files, and serves ranges', async () => {
    const a = await fetch(base); assert.equal(a.headers.get('cross-origin-opener-policy'), 'same-origin'); assert.equal(a.headers.get('cross-origin-embedder-policy'), 'require-corp'); assert.match(a.headers.get('content-security-policy')!, /default-src 'none'.*connect-src 'self'/); assert.equal(a.headers.get('cache-control'), 'no-cache');
    const m = await (await fetch(`${base}images/manifest.json`)).json() as { core: string; kernel: { file: string } }, k = await fetch(`${base}images/${m.kernel.file}`, { headers: { Range: 'bytes=10-19' } }); assert.equal(k.status, 206); assert.equal((await k.arrayBuffer()).byteLength, 10); assert.match(k.headers.get('cache-control')!, /immutable/); assert.match(k.headers.get('content-range')!, /^bytes 10-19\/\d+$/);
    assert.equal((await fetch(`${base}images/${m.core}`)).headers.get('content-type'), 'application/wasm'); assert.equal((await fetch(`${base}images/${m.core}`, { headers: { Range: 'bytes=99999999-' } })).status, 416); assert.equal((await fetch(base, { method: 'POST' })).status, 405);
  });
  const raw = (text: string) => new Promise<string>((r) => { let o = ''; const c = connect(port, '127.0.0.1', () => c.write(text)); c.on('data', (d) => { o += d; if (o.includes('\r\n\r\n')) c.end(); }).on('close', () => r(o)); });
  test('never leaves its folder', async () => { for (const t of ['/../package.json', '/images/../../package.json', '/%2e%2e/package.json', '//etc/hosts', '/.git/config', '/..\\package.json']) assert.match(await raw(`GET ${t} HTTP/1.1\r\nHost: localhost\r\n\r\n`), /^HTTP\/1.1 404/, t); });
  test('serves the index of a folder, and the types that a site needs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'scuba-site-')); for (const d of ['sub', 'images']) mkdirSync(join(dir, d)); writeFileSync(join(dir, '_headers'), '/*\n  X-Content-Type-Options: nosniff\n'); writeFileSync(join(dir, 'images', 'manifest.json'), '{}'); writeFileSync(join(dir, 'index.html'), 'top'); writeFileSync(join(dir, 'sub', 'index.html'), 'below'); for (const f of ['a.svg', 'a.png', 'a.webp', 'a.woff2', 'a.webmanifest']) writeFileSync(join(dir, f), 'x');
    const p = spawn(bin, ['serve', '--dist', dir, '--listen', '127.0.0.1:0'], { stdio: ['ignore', 'pipe', 'ignore'] }); try {
      const base = await new Promise<string>((r, no) => { p.stdout.once('data', (d) => r(String(d).split('\n')[0]!)); p.once('exit', (c) => no(new Error(`the server stopped with code ${c}`))); }), get = async (q: string) => { const r = await fetch(base + q); return [r.status, r.headers.get('content-type')?.split(';')[0], await r.text()]; };
      assert.deepEqual(await get('sub/'), [200, 'text/html', 'below']); assert.equal((await get('sub'))[0], 404); assert.equal((await get('none/'))[0], 404); assert.equal((await get('sub/../../'))[0] === 200, true);  // the client resolves the dots, so this is the top folder
      for (const [f, t] of [['a.svg', 'image/svg+xml'], ['a.png', 'image/png'], ['a.webp', 'image/webp'], ['a.woff2', 'font/woff2'], ['a.webmanifest', 'application/manifest+json']]) assert.deepEqual(await get(f!), [200, t, 'x']);
    } finally { p.kill(); rmSync(dir, { recursive: true }); }
  });
  test('only accepts network connections from its own page or a listed origin', async () => {
    const ws = (host: string, origin: string) => raw(`GET /net HTTP/1.1\r\nHost: ${host}\r\n${origin && `Origin: ${origin}\r\n`}Upgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`).then((r) => r.slice(9, 12)); // gitleaks:allow, the sample from RFC 6455
    assert.equal(await ws(`localhost:${port}`, `http://localhost:${port}`), '101'); assert.equal(await ws(`localhost:${port}`, 'https://app.example.com'), '101'); for (const [h, o] of [[`localhost:${port}`, 'https://evil.example'], [`localhost:${port}`, ''], [`evil.example:${port}`, `http://evil.example:${port}`], [`localhost:${port}`, 'null'], [`localhost:${port}`, `http://localhost:${port + 1}`]] as const) assert.equal(await ws(h, o), '403', `${h} ${o}`);
  });
});
