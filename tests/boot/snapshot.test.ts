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
  const held = (await vm.stats()).snapshotBytes; for (const id of ids) assert.ok(await vm.deleteSnapshot(id)); assert.ok((await vm.stats()).snapshotBytes <= held); await assert.rejects(vm.restore(ids[0]!), (e) => e instanceof SandboxError && e.code === 'not-found');
  assert.equal(await sh('cat /root/n'), '1');
});
test('a restored machine gets fresh entropy and the right time', async () => {
  const s = await vm.snapshot(), draw = async () => { await vm.restore(s.id); return sh('head -c 16 /dev/urandom | md5sum'); }; assert.notEqual(await draw(), await draw());
  assert.ok(Math.abs(Number(await sh('date +%s')) - Date.now() / 1000) < 3);
});
test('a command that runs during a restore fails with a typed error', async () => { const s = await vm.snapshot(), p = vm.exec('sleep 20'); p.catch(() => {}); await new Promise((r) => setTimeout(r, 100)); await vm.restore(s.id); await assert.rejects(p, (e) => e instanceof SandboxError && e.code === 'restored'); assert.equal(await sh('echo ok'), 'ok'); });
test('a fork is independent', async () => {
  await sh('echo parent > /root/who; sync'); const f = await vm.fork(); try { await sh('echo child > /root/who', f); assert.equal(await sh('cat /root/who'), 'parent'); assert.equal(await sh('cat /root/who', f), 'child'); assert.ok((await f.stats()).instructions > 0); } finally { f.kill(); }
});
test('reset gives a clean machine and kill always works', async () => {
  await sh('echo x > /root/gone'); await vm.reset(); assert.equal(await sh('ls /root/gone 2>&1 | wc -l; ls /root'), '1\nDocuments');
  const hung = vm.exec('while :; do :; done', { timeoutMs: 60000 }); vm.kill(); await assert.rejects(hung, (e) => e instanceof SandboxError && e.code === 'exited');
});
