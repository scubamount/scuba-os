/** Phase 3 gate: copy-on-write disks, snapshot, restore, fork, reset, kill. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch, type Sandbox, SandboxError } from '../../web/src/node.ts';
let vm: Sandbox;
before(async () => { vm = await launch({ mode: 'desktop' }); });
after(() => vm?.kill());
const sh = async (c: string, v = vm) => (await v.exec(c)).stdout.trim();
const shot = async () => Buffer.from(await vm.screenshot({ height: 730 })).toString('base64');

test('restore rolls back memory, disk, processes and screen', async () => {
  await vm.waitForIdle(); const before_ = await shot(); await sh('echo keep > /root/a; sync'); const s = await vm.snapshot('clean');
  await sh('echo drop > /root/a; dd if=/dev/urandom of=/root/big bs=1M count=8 2>/dev/null; sync; rm -rf /usr/share/xfe; echo x > /dev/shm/y'); await vm.click(16, 752); await vm.waitForIdle(); assert.equal((await vm.windows()).length, 1); assert.notEqual(await shot(), before_);
  const r = await vm.restore(s.id); console.log(`# snapshot ${s.tookMs.toFixed(1)} ms, restore ${r.restoreMs.toFixed(1)} ms, ${r.pages} pages`);
  assert.equal(await sh('cat /root/a; ls /root/big /dev/shm/y 2>/dev/null; ls /usr/share/xfe'), 'keep\nicons\nxferc'); assert.equal((await vm.windows()).length, 0); assert.equal(await shot(), before_); assert.ok(r.restoreMs < 200, `restore took ${r.restoreMs} ms`);
});
test('snapshots form a tree and restore in any order', async () => {
  const ids: string[] = []; for (let i = 0; i < 4; i++) { await sh(`echo ${i} > /root/n; dd if=/dev/zero of=/tmp/f${i} bs=64k count=8 2>/dev/null; sync`); ids.push((await vm.snapshot()).id); }
  for (const i of [2, 0, 3, 1, 1]) { await vm.restore(ids[i]!); assert.equal(await sh('cat /root/n; ls /tmp | grep -c ^f'), `${i}\n${i + 1}`); }
  const held = (await vm.stats()).snapshotBytes; for (const id of ids) assert.ok(await vm.deleteSnapshot(id)); assert.ok((await vm.stats()).snapshotBytes < held); await assert.rejects(vm.restore(ids[0]!), (e) => e instanceof SandboxError && e.code === 'not-found');
  assert.equal(await sh('cat /root/n'), '1');
});
test('a restored machine gets fresh entropy and the right time', async () => {
  const s = await vm.snapshot(), draw = async () => { await vm.restore(s.id); return sh('head -c 16 /dev/urandom | md5sum'); }; assert.notEqual(await draw(), await draw());
  assert.ok(Math.abs(Number(await sh('date +%s')) - Date.now() / 1000) < 3);
});
test('a virtual clock goes back with the machine, and a click on it takes no longer than a click', async () => {
  const v = await launch({ mode: 'shell', clock: 'virtual' }), wait = { timeoutMs: 9e7 }, day = async (m = v) => Number(await sh('date +%s', m)); let f: Sandbox | undefined; try {
    await v.exec('sleep 82800', wait); const then = await day(), s = await v.snapshot(); assert.ok(then - Date.now() / 1000 > 82_000); await v.exec('sleep 7200', wait); assert.ok((await day()) - then >= 7200); await v.restore(s.id); assert.ok(Math.abs((await day()) - then) <= 1, `${(await day()) - then} s off after a restore`); f = await v.fork(s.id); assert.ok(Math.abs((await day(f)) - then) <= 1, 'also in a copy'); const id = 'head -c 8 /dev/urandom | md5sum'; assert.notEqual(await sh(id, v), await sh(id, f));
    const t = performance.now(); await v.click(20, 20); assert.ok(performance.now() - t < 3000, 'also where no timer is set'); await v.waitForIdle({ timeoutMs: 3000 });
    const big = await v.exec('timeout 5 wc -c', { stdin: 'x'.repeat(600_000) }); assert.equal(big.stdout, '600000\n', 'a big input costs no time inside');
  } finally { v.kill(); f?.kill(); }
  const d = await launch({ mode: 'desktop', clock: 'virtual' }), up = async () => Number(await sh("cut -d' ' -f1 /proc/uptime", d)); try { const a = await up(); await d.click(500, 300); const b = await up(); assert.ok(b - a < 1, `a click took ${(b - a).toFixed(1)} s`);
    await sh('xfw > /dev/null 2>&1 &', d); assert.deepEqual((await d.observe()).windows.map((w) => w.title), ['untitled'], 'a new window is on the next picture');
    for (let i = 0; i < 3; i++) { await sh(`rm -f /tmp/n; st -g 20x3 sh -c 'for i in $(seq 1 9); do printf "\\r%s" $i; echo $i > /tmp/n; sleep 0.5; done; echo DONE > /tmp/n; sleep 99999' > /dev/null 2>&1 &`, d); await sh('while [ ! -e /tmp/n ]; do sleep 0.02; done', d); await d.waitForIdle({ quietMs: 700 }); assert.equal(await sh('cat /tmp/n; pkill st', d), 'DONE', 'a number each half second is never quiet for 0.7 s'); }
  } finally { d.kill(); }
});
test('a command that runs during a restore fails with a typed error', async () => { const s = await vm.snapshot(), p = vm.exec('sleep 20'); p.catch(() => {}); await new Promise((r) => setTimeout(r, 100)); await vm.restore(s.id); await assert.rejects(p, (e) => e instanceof SandboxError && e.code === 'restored'); assert.equal(await sh('echo ok'), 'ok'); });
test('a fork is independent', async () => {
  await sh('echo parent > /root/who; sync'); const f = await vm.fork(); try { await sh('echo child > /root/who', f); assert.equal(await sh('cat /root/who'), 'parent'); assert.equal(await sh('cat /root/who', f), 'child'); } finally { f.kill(); }
});
test('a fork does not take answers to the commands of its parent', async () => {
  const p = vm.exec('sleep 0.4; echo parent; exit 42'); await new Promise((r) => setTimeout(r, 100)); const f = await vm.fork();
  try { const r = await f.exec('sleep 0.8; echo child'); assert.deepEqual([r.exitCode, r.stdout], [0, 'child\n']); assert.equal((await p).stdout, 'parent\n'); } finally { f.kill(); }
});
test('a snapshot during a file transfer is whole: restore and fork work', async () => {
  const big = new Uint8Array(6 << 20).fill(7), out: Array<Promise<unknown>> = []; let f: Sandbox | undefined;
  for (let i = 0; i < 3; i++) { const w = vm.writeFile('/tmp/big', big); w.catch(() => {}); await new Promise((r) => setTimeout(r, 4 + 5 * i)); const s = await vm.snapshot(); if (i === 2) { f = await vm.fork(s.id); } await w; assert.equal(await sh('md5sum < /tmp/big | cut -c1-8; echo $?'), `${await sh('head -c 6291456 /dev/zero | tr "\\0" "\\007" | md5sum | cut -c1-8')}\n0`); await vm.restore(s.id); assert.equal(await sh('echo ok'), 'ok'); await vm.deleteSnapshot(s.id); out.push(w); }
  assert.equal(await sh('echo ok', f), 'ok'); f?.kill(); await Promise.all(out);
});
test('a snapshot that is deleted during its own restore does not damage the disk', async () => {
  await sh('echo precious > /root/keep; sync'); for (let i = 0; i < 12; i++) {
    const s = await vm.snapshot(), load = vm.exec('dd if=/dev/urandom of=/root/junk bs=64k count=64 conv=fsync 2>/dev/null; find / -xdev -type f -exec cat {} + 2>/dev/null | head -c 9000000 >/dev/null'); load.catch(() => {}); await new Promise((r) => setTimeout(r, 3 * i));
    const [r] = await Promise.allSettled([vm.restore(s.id), vm.deleteSnapshot(s.id)]); if (r.status === 'rejected') assert.equal((r.reason as SandboxError).code, 'not-found'); await load.catch(() => {}); assert.equal(await sh('echo 3 > /proc/sys/vm/drop_caches; cat /root/keep'), 'precious');
  }
});
test('reset gives a clean machine and kill always works', async () => {
  await sh('echo x > /root/gone'); await vm.reset(); assert.equal(await sh('ls /root/gone 2>&1 | wc -l; ls /root'), '1\nDocuments');
  const hung = vm.exec('while :; do :; done', { timeoutMs: 60000 }); vm.kill(); await assert.rejects(hung, (e) => e instanceof SandboxError && e.code === 'exited');
});
