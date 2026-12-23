/** Phase 2 gate, headless half: the guest boots to X, a window manager and three real programs. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { charKey } from '../../web/src/keys.ts';
import { launch, type Sandbox } from '../../web/src/node.ts';
let vm: Sandbox;
before(async () => { vm = await launch({ mode: 'desktop' }); console.log(`# desktop in ${vm.boot_.bootMs.toFixed(0)} ms, ${(vm.boot_.instructions / 1e6).toFixed(1)}M instructions`); });
test('the desktop starts within its budget', () => assert.ok(vm.boot_.bootMs < 6000, `${vm.boot_.bootMs.toFixed(0)} ms`));
after(() => vm?.kill());
const waitFor = async <T>(what: string, f: () => Promise<T | undefined | false>, ms = 8000): Promise<T> => { const end = Date.now() + ms; for (;;) { const v = await f(); if (v) return v; if (Date.now() > end) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 50)); } };
const win = (re: RegExp) => waitFor(String(re), async () => (await vm.windows()).find((w) => re.test(w.title)));

test('X, the window manager and the agent run', async () => { const ps = (await vm.exec('ps')).stdout; for (const p of ['Xfbdev', 'jwm', 'scuba-agentd']) assert.match(ps, new RegExp(p)); assert.equal((await vm.exec('cat /sys/class/net/*/address')).stdout.trim(), '00:00:00:00:00:00'); });
test('an idle desktop is quiet', async () => { const a = await vm.stats(), t = performance.now(); await vm.waitForIdle({ quietMs: 1500, timeoutMs: 6000 }); const mips = ((await vm.stats()).instructions - a.instructions) / (performance.now() - t) / 1000; assert.ok(mips < 3, `an idle desktop used ${mips.toFixed(1)} MIPS`); });
test('the terminal opens from the taskbar and takes keyboard input', async () => {
  await vm.click(16, 752); await win(/^st$/); await vm.waitForIdle();
  await vm.type(`echo "Typed: ~!@#$%^&*()_+{}|:<>?" > /tmp/typed; uname -m >> /tmp/typed\n`); await waitFor('typed', async () => /riscv64/.test(await vm.readText('/tmp/typed').catch(() => '')));
  // A slow host sends keys in a burst. The guest's input layer holds 64 events, so the core must not hand over more than the guest has read.
  const text = 'abcdefghij'.repeat(30), sum = (await vm.exec(`echo ${text} | md5sum`)).stdout;
  for (const busy of [false, true]) {
    if (busy) await vm.exec('(while :; do :; done) > /dev/null 2>&1 & echo $! > /tmp/busy');
    for (const c of `echo ${text} | md5sum > /tmp/burst-${busy}\n`) { const k = charKey(c); if (k.shift) vm.input([[0, 1, 42, 1]]); vm.input([[0, 1, k.code, 1]]); vm.input([[0, 1, k.code, 0]]); if (k.shift) vm.input([[0, 1, 42, 0]]); }
    await waitFor(`burst, busy ${busy}`, async () => (await vm.exec(`cat /tmp/burst-${busy}`)).stdout === sum);
  }
  await vm.exec('kill $(cat /tmp/busy)');
  assert.equal(await vm.readText('/tmp/typed'), 'Typed: ~!@#$%^&*()_+{}|:<>?\nriscv64\n');
});
test('Delete works at each prompt of the terminal, and Delete and Insert work in vi', async () => {
  // Only in its keypad mode does st send codes for these keys that BusyBox knows. BusyBox drops any other code, and the text that comes right after it.
  const idle = () => vm.waitForIdle(), run = async (...steps: string[]) => { for (const s of steps) { await vm.type(s); await idle(); } }, press = async (...keys: string[]) => { for (const k of keys) await vm.key(k); };
  const edit = async (where: string) => { await vm.type('echo abcXdef > /tmp/del'); await press('Home', ...Array<string>(8).fill('Right'), 'Delete'); await run('YZ', '\n'); assert.equal(await vm.readText('/tmp/del'), 'abcYZdef\n', where); };
  await edit('at a prompt'); for (const steps of [['vi /etc/hosts\n', ':q\n'], ['less /etc/profile\n', 'q'], ['top\n', 'q'], ['sh\n'], ['env -i sh\n']]) { await run(...steps); await edit(`after ${steps[0]}`); }
  await vm.writeFile('/tmp/vi', 'abcXdef\n'); await run('vi /tmp/vi\n'); await press('Right', 'Right', 'Right', 'Delete', 'Insert'); await run('YZ'); await press('Escape'); await idle(); await run(':wq\n'); assert.equal(await vm.readText('/tmp/vi'), 'abcYZdef\n', 'in vi');
  assert.doesNotMatch(await vm.serialTail(), /\x1b=/, 'the serial console can be open in the terminal of a person, so its keypad stays as it is');
});
test('the editor opens a file, edits it and saves it', async () => {
  await vm.writeFile('/root/note.txt', 'line one\n'); await vm.exec('xfw /root/note.txt >/dev/null 2>&1 &'); const w = await win(/note\.txt/); await vm.waitForIdle();
  await vm.click(w.x + 200, w.y + 200); await vm.key('ctrl+End'); await vm.type('line two'); await vm.key('ctrl+s');
  await waitFor('save', async () => (await vm.readText('/root/note.txt')).includes('line two')); assert.match(await vm.readText('/root/note.txt'), /^line one\nline two\n?$/);
  await vm.key('alt+F4'); await waitFor('close', async () => !(await vm.windows()).some((x) => /note/.test(x.title)));
});
test('the file manager lists the home folder', async () => { await vm.click(46, 752); const w = await win(/Xfe/); assert.ok(w.width > 300 && w.width < 1000, `size ${w.width}x${w.height}`); await vm.waitForIdle(); await vm.key('alt+F4'); await waitFor('close', async () => !(await vm.windows()).some((x) => /Xfe/.test(x.title))); await vm.waitForIdle(); });
test('a window follows the mouse to the last step, both ways', async () => {
  // The way back failed every time while the X server dropped a motion that left the title bar.
  for (const d of [1, -1]) { const w = await win(/^st$/); await vm.drag({ x: w.x + 200, y: w.y - 12 }, { x: w.x + 200 + 120 * d, y: w.y - 12 + 100 * d }); await vm.waitForIdle(); const m = await win(/^st$/); assert.deepEqual([m.x - w.x, m.y - w.y], [120 * d, 100 * d]); }
});
test('screenshots are PNG files and regions are checked', async () => {
  const png = await vm.screenshot({ x: 0, y: 736, width: 200, height: 32 }), v = new DataView(png.buffer); assert.deepEqual([...png.subarray(1, 4)], [80, 78, 71]); assert.deepEqual([v.getUint32(16), v.getUint32(20)], [200, 32]);
  await assert.rejects(vm.screenshot({ x: 1000, width: 100 }), /outside/); await assert.rejects(vm.click(5000, 1), /outside/);
});
test('the clipboard moves text both ways', async () => { await vm.setClipboard('héllo ✓'); assert.equal((await vm.exec('xclip -o -selection clipboard')).stdout, 'héllo ✓'); await vm.exec('xclip -selection clipboard', { stdin: 'from the guest' }); assert.equal(await vm.getClipboard(), 'from the guest'); });
test('the window manager comes back after it stops', async () => { const pid = async () => (await vm.exec('pidof jwm')).stdout.trim(), old = await pid(); await vm.exec('kill -9 $(pidof jwm)'); await waitFor('jwm', async () => { const p = await pid(); return p && p !== old; }); await vm.waitForIdle(); await vm.click(16, 752); await win(/^st$/); });
test('a broken machine still shows its screen', async () => { const s = await vm.snapshot(); await vm.exec('rm -rf /usr/*'); const o = await vm.observe(); assert.ok(o.png.length > 100); assert.deepEqual(o.windows, []); assert.match(o.windowsError!, /not found|No such file/i); await vm.restore(s.id); assert.ok((await vm.observe()).windows.length > 0); });
