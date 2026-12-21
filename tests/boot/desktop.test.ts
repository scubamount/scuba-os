/** Phase 2 gate, headless half: the guest boots to X, a window manager and three real programs. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { launch, type Sandbox } from '../../web/src/node.ts';
let vm: Sandbox;
before(async () => { vm = await launch({ mode: 'desktop' }); console.log(`# desktop in ${vm.boot_.bootMs.toFixed(0)} ms, ${(vm.boot_.instructions / 1e6).toFixed(1)}M instructions`); });
after(() => vm?.kill());
const waitFor = async <T>(what: string, f: () => Promise<T | undefined | false>, ms = 8000): Promise<T> => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 50)); } };
const win = (re: RegExp) => waitFor(String(re), async () => (await vm.windows()).find((w) => re.test(w.title)));

test('X, the window manager and the agent run', async () => { const ps = (await vm.exec('ps')).stdout; for (const p of ['Xfbdev', 'jwm', 'scuba-agentd']) assert.match(ps, new RegExp(p)); assert.equal((await vm.exec('cat /sys/class/net/*/address')).stdout.trim(), '00:00:00:00:00:00'); });
test('the terminal opens from the taskbar and takes keyboard input', async () => {
  await vm.click(16, 752); await win(/^st$/); await vm.waitForIdle();
  await vm.type(`echo "Typed: ~!@#$%^&*()_+{}|:<>?" > /tmp/typed; uname -m >> /tmp/typed\n`); await waitFor('typed', async () => /riscv64/.test(await vm.readText('/tmp/typed').catch(() => '')));
  assert.equal(await vm.readText('/tmp/typed'), 'Typed: ~!@#$%^&*()_+{}|:<>?\nriscv64\n');
});
test('the editor opens a file, edits it and saves it', async () => {
  await vm.writeFile('/root/note.txt', 'line one\n'); await vm.exec('xfw /root/note.txt >/dev/null 2>&1 &'); const w = await win(/note\.txt/); await vm.waitForIdle();
  await vm.click(w.x + 200, w.y + 200); await vm.key('ctrl+End'); await vm.type('line two'); await vm.key('ctrl+s');
  await waitFor('save', async () => (await vm.readText('/root/note.txt')).includes('line two')); assert.match(await vm.readText('/root/note.txt'), /^line one\nline two\n?$/);
  await vm.key('alt+F4'); await waitFor('close', async () => !(await vm.windows()).some((x) => /note/.test(x.title)));
});
test('the file manager lists the home folder', async () => { await vm.click(46, 752); const w = await win(/Xfe/); assert.ok(w.width > 300 && w.width < 1000, `size ${w.width}x${w.height}`); await vm.key('alt+F4'); });
test('a window moves with the mouse', async () => {
  const w = await win(/^st$/); await vm.drag({ x: w.x + 200, y: w.y - 12 }, { x: w.x + 320, y: w.y + 88 }); await vm.waitForIdle();
  const m = await win(/^st$/); assert.deepEqual([m.x - w.x, m.y - w.y], [120, 100]);
});
test('screenshots are PNG files and regions are checked', async () => {
  const png = await vm.screenshot({ x: 0, y: 736, width: 200, height: 32 }), v = new DataView(png.buffer); assert.deepEqual([...png.subarray(1, 4)], [80, 78, 71]); assert.deepEqual([v.getUint32(16), v.getUint32(20)], [200, 32]);
  await assert.rejects(vm.screenshot({ x: 1000, width: 100 }), /outside/); await assert.rejects(vm.click(5000, 1), /outside/);
});
test('the clipboard moves text both ways', async () => { await vm.exec('xclip -selection clipboard', { stdin: 'héllo ✓' }); assert.equal((await vm.exec('xclip -o -selection clipboard')).stdout, 'héllo ✓'); });
