/** Phase 1 gate: real Linux boots to a working shell, headless, and runs real commands. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { zstdDecompressSync } from 'node:zlib';
import { Core, RUN } from '../../web/src/core.ts';
import { Machine } from '../../web/src/machine.ts';
import { DEFAULT_IMAGES, launch, type Sandbox, SandboxError } from '../../web/src/node.ts';
let vm: Sandbox;
before(async () => { vm = await launch({ mode: 'shell' }); console.log(`# booted in ${vm.boot_.bootMs.toFixed(0)} ms, ${(vm.boot_.instructions / 1e6).toFixed(1)}M instructions`); });
test('the shell starts within its budget', () => assert.ok(vm.boot_.bootMs < 2000, `${vm.boot_.bootMs.toFixed(0)} ms`));
after(() => vm?.kill());
const sh = async (c: string) => { const r = await vm.exec(c); assert.equal(r.exitCode, 0, r.stderr); return r.stdout.trim(); };

test('uname reports the kernel we built', async () => assert.match(await sh('uname -a'), /^Linux scuba 6\.18\.70-scuba .*riscv64/));
test('the interactive shell on the virtio console answers', async () => {
  let out = ''; const off = vm.streamSerial((t) => { out += t; }); await vm.writeSerial('echo con$((40+2))sole\n');
  for (let i = 0; i < 100 && !out.includes('con42sole'); i++) await new Promise((r) => setTimeout(r, 20)); off(); assert.match(out, /con42sole/);
});
test('files round trip through the shell and through the API', async () => {
  assert.equal(await sh('echo "hello disk" > /tmp/a && cat /tmp/a'), 'hello disk');
  const data = crypto.getRandomValues(new Uint8Array(60000)), big = new Uint8Array(600000); for (let i = 0; i < 10; i++) big.set(data, i * 60000);
  await vm.writeFile('/tmp/deep/dir/blob', big, 0o640); assert.deepEqual(await vm.readFile('/tmp/deep/dir/blob'), big);
  assert.equal((await sh('sha256sum /tmp/deep/dir/blob')).split(' ')[0], createHash('sha256').update(big).digest('hex'));
  assert.equal((await vm.stat('/tmp/deep/dir/blob')).mode, 0o640); assert.deepEqual((await vm.list('/tmp/deep')).map((e) => [e.name, e.type]), [['dir', 'dir']]);
});
test('integer and floating point math match the host', async () => {
  assert.equal(await sh('echo $((123456789 * 987654321 % 1000007))'), String((123456789n * 987654321n) % 1000007n));
  const want = Array.from({ length: 200 }, (_, i) => Math.sin(i) * Math.sqrt(i) + Math.exp(-i / 50)).reduce((a, b) => a + b, 0);
  assert.equal(Number(await sh(`awk 'BEGIN { for (i = 0; i < 200; i++) s += sin(i) * sqrt(i) + exp(-i / 50); printf "%.10f", s }'`)).toFixed(8), want.toFixed(8));
});
test('exec separates streams, exit codes, signals, stdin and timeouts', async () => {
  const r = await vm.exec('echo out; echo err >&2; exit 3'); assert.deepEqual([r.exitCode, r.stdout, r.stderr], [3, 'out\n', 'err\n']);
  assert.equal((await vm.exec(['printf', '%s|', 'a b', '$HOME'])).stdout, 'a b|$HOME|'); assert.equal((await vm.exec('tr a-z A-Z', { stdin: 'shout' })).stdout, 'SHOUT');
  assert.equal((await vm.exec('kill -TERM $$')).signal, 15); const t = await vm.exec('sleep 30', { timeoutMs: 200 }); assert.ok(t.timedOut && t.signal === 9);
  assert.equal((await vm.exec('pwd; echo $X', { cwd: '/tmp', env: { X: 'y z' } })).stdout, '/tmp\ny z\n');
  const big = await vm.exec('yes | head -c 300000', { maxOutputBytes: 1000 }); assert.ok(big.truncated && big.stdout.length === 1000);
  const many = await Promise.all(Array.from({ length: 8 }, (_, i) => vm.exec(`sleep 0.0${i}; echo ${i}`))); assert.deepEqual(many.map((m) => m.stdout.trim()), ['0', '1', '2', '3', '4', '5', '6', '7']);
});
test('errors are typed', async () => {
  await assert.rejects(vm.readFile('/nope'), (e) => e instanceof SandboxError && e.code === 'not-found'); await assert.rejects(vm.exec(['no-such-program']), (e) => e instanceof SandboxError && e.code === 'not-found');
});
test('pipes and devices are refused as files, and do not stop the agent', async () => {
  await sh('mkfifo /tmp/pipe; ln -s /dev/zero /tmp/zero'); const no = (e: unknown) => e instanceof SandboxError && /Not a regular file/.test(e.message);
  for (const p of ['/tmp/pipe', '/tmp/zero']) { await assert.rejects(vm.readFile(p), no); await assert.rejects(vm.writeFile(p, 'x'), no); } assert.equal(await sh('echo alive'), 'alive');
});
test('long argument lists and wrong time limits', async () => {
  assert.equal((await vm.exec(['sh', '-c', 'echo $#', 'sh', ...Array.from({ length: 1000 }, (_, i) => `${i}`)])).stdout, '1000\n'); const wrong = (e: unknown) => e instanceof SandboxError && e.code === 'invalid';
  await assert.rejects(vm.exec('true', { timeoutMs: 0 }), wrong); await assert.rejects(vm.exec(['echo', 'x'.repeat(2 << 20)]), wrong); assert.equal((await vm.exec('echo ok', { timeoutMs: Infinity })).stdout, 'ok\n');
});
test('requests end when the guest agent dies, and the next one works', async () => {
  const v = await launch(); try { const p = v.exec('sleep 60'), gone = assert.rejects(p, (e) => e instanceof SandboxError && e.code === 'agent-unavailable'); await v.writeSerial('kill -9 $(pidof scuba-agentd)\n'); await gone; assert.equal((await v.exec('echo back')).stdout, 'back\n'); await v.waitForIdle(); } finally { v.kill(); }
});
test('restart keeps the options of a fork, and a second restart waits its turn', async () => {
  const a = await launch({ ramMib: 64 }), f = await a.fork(); a.kill();
  try { const one = f.reset(), two = f.reset(); await assert.rejects(two, (e) => e instanceof SandboxError && e.code === 'busy'); await one; assert.equal((await f.stats()).ramMib, 64); assert.equal((await f.exec('echo ok')).stdout, 'ok\n'); } finally { f.kill(); }
});
test('the guest has no network interface except loopback', async () => assert.equal(await sh('ls /sys/class/net'), 'lo'));
test('poweroff reports an exit event', async () => { const v = await launch(); const gone = new Promise<string>((r) => v.on((e) => { if (e.type === 'exit') r(e.reason); })); v.exec('poweroff -f').catch(() => {}); assert.equal(await gone, 'poweroff'); v.kill(); });

test('a disk that does not load stops the start at once, with its reason', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'scuba-')); try {
    for (const f of readdirSync(DEFAULT_IMAGES)) if (/^root.*\.scz$/.test(f)) writeFileSync(join(dir, f), new Uint8Array(statSync(join(DEFAULT_IMAGES, f)).size)); else symlinkSync(join(DEFAULT_IMAGES, f), join(dir, f));
    const t = performance.now(); await assert.rejects(launch({ mode: 'desktop', images: `${dir}/` }), (e: Error & { code?: string }) => { assert.equal(e.code, 'io', e.message); return /did not load/.test(e.message); }); assert.ok(performance.now() - t < 15_000);
  } finally { rmSync(dir, { recursive: true }); }
});
test('a boot that ends in a panic is an error at once, not a wait for the time limit', async () => {
  const t = performance.now(); await assert.rejects(launch({ mode: 'shell', cmdline: 'rdinit=/none init=/none' }).then((v) => v.kill()), (e: SandboxError) => e.code === 'exited' && /stopped before it was ready/.test(e.message)); assert.ok(performance.now() - t < 5000, `${(performance.now() - t).toFixed(0)} ms`);
});
test('Linux starts when the host pauses for half a second, at any point', () => {
  // The clock here is made up, so each start is the same on every computer.
  const at = (n: string) => readFileSync(join(DEFAULT_IMAGES, n)), m = JSON.parse(at('manifest.json').toString()), mod = new WebAssembly.Module(at(m.core)), kernel = zstdDecompressSync(at(m.kernel.file)), initrd = zstdDecompressSync(at(m.initramfs.file)), bad: number[] = [];
  for (let pause = 4e6; pause < 24e6; pause += 25e4) {
    let out = '', now = 0, r = 0, paused = false; const c = new Core(mod, { console: (p, b) => { if (!p) out += new TextDecoder().decode(b); }, blk: () => -1, net() {} }, { ramMib: 128, width: 1024, height: 768, flags: 0 }), { x } = c;
    x.sc_set_epoch_us(1.79e15); c.boot(kernel, initrd, 'quiet console=hvc0 panic=-1 scuba.mode=shell', new Uint8Array(64).fill(7));
    for (let n = 0; n < 5000 && r < RUN.POWEROFF && !out.includes('shell ready'); n++) { const i = x.sc_counter(0); r = x.sc_run(5e4, now); now += (x.sc_counter(0) - i) / 700 + (r === RUN.IDLE ? Math.max(0, x.sc_idle_us()) : 0) + 1; if (!paused && x.sc_counter(0) >= pause) { paused = true; now += 5e5; } }
    if (!out.includes('shell ready')) bad.push(pause);
  }
  assert.deepEqual(bad, []);
});
test('a prepared machine starts without reading a file again, and other options load their own', async () => {
  const read: string[] = [], bytes = (n: string) => new Uint8Array(readFileSync(join(DEFAULT_IMAGES, n))), m = new Machine({ bytes: async (n) => { read.push(n); return bytes(n); }, range: async (n, a, b) => { read.push(n); return bytes(n).subarray(a, b); } }, () => {});
  try {
    await m.prepare({ mode: 'desktop' }); const before = read.length; assert.ok(before > 8, 'the disk pieces of a normal start are here too'); await m.boot({ mode: 'desktop' }); assert.deepEqual(read.slice(before).filter((n) => !n.startsWith('root-')), [], 'nothing but single pieces of the disk may still come'); assert.ok(read.length - before < 4, `${read.length - before} reads during the start`);
    await assert.rejects(m.prepare(), (e: SandboxError) => e.code === 'busy'); m.kill();
  } finally { m.kill(); }
  const n = new Machine({ bytes: async (f) => { read.push(f); return bytes(f); }, range: async (f, a, b) => bytes(f).subarray(a, b) }, () => {}); try { await n.prepare({ mode: 'desktop' }); const before = read.length; await n.boot({ mode: 'shell' }); assert.ok(read.length > before, 'a shell does not use what was loaded for a desktop'); } finally { n.kill(); }
});
