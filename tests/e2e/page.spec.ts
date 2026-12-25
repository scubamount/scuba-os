/** Drives the real page with real browser input. The guest confirms every result. */
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { charKey, CODE } from '../../web/src/keys.ts';
import type { Sandbox } from '../../web/src/sandbox.ts';
import type { Screen } from '../../web/src/browser.ts';
declare global { interface Window { scuba?: Sandbox; scubaScreen?: Screen } }
const problems = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const l: string[] = []; problems.set(page, l); page.on('console', (m) => { if ((m.type() === 'error' && !/interactive-widget|chrome:\/\/juggler\//.test(m.text())) || /Content.Security/i.test(m.text())) l.push(m.text()); }); page.on('pageerror', (e) => l.push(String(e))); page.on('request', (r) => { if (new URL(r.url()).origin !== new URL(page.url() === 'about:blank' ? r.url() : page.url()).origin && !/^(blob|data):/.test(r.url())) l.push(`foreign request ${r.url()}`); }); });  // chrome://juggler is the part of Playwright that drives Firefox
const open = async (page: Page, q = '?size=1024x768') => { await page.goto(`/${q}`); await expect(page.locator('html[data-ready]')).toBeAttached({ timeout: 40_000 }); };
const sh = (page: Page, c: string) => page.evaluate(async (x) => (await window.scuba!.exec(x)).stdout.trim(), c);
/** Guest pixel to page pixel. */
const at = async (page: Page, x: number, y: number) => { const b = (await page.locator('#screen').boundingBox())!; return [b.x + ((x + 0.5) * b.width) / 1024, b.y + ((y + 0.5) * b.height) / 768] as const; };
const click = async (page: Page, x: number, y: number) => { const p = await at(page, x, y); await page.mouse.move(...p); await page.mouse.down(); await page.waitForTimeout(40); await page.mouse.up(); };
/** Playwright's own `type` never presses Shift. A person does. */
const names = new Map([...CODE].map(([k, v]) => [v, k]));
const type = async (page: Page, text: string) => { for (const c of text) { const k = charKey(c), n = names.get(k.code)!; await page.keyboard.press(k.shift ? `Shift+${n}` : n); } };
const terminal = async (page: Page) => { await click(page, 18, 752); await expect.poll(() => page.evaluate(async () => (await window.scuba!.windows()).some((w) => w.focused && w.title === 'st'))).toBe(true); };

test('boots to a desktop, takes mouse and keyboard input, and stays offline', async ({ page }) => {
  await open(page); await expect(page.locator('#cover')).toBeHidden(); expect(await page.evaluate(() => crossOriginIsolated)).toBe(true); expect(await sh(page, 'uname -m')).toBe('riscv64'); expect(await sh(page, 'ls /sys/class/net')).toBe('lo');
  await terminal(page); await type(page, 'echo "Mixed CASE {[~|]} 100%" > /tmp/typed\n'); await expect.poll(() => sh(page, 'cat /tmp/typed 2>/dev/null')).toBe('Mixed CASE {[~|]} 100%');
  await type(page, 'echo abcXdef > /tmp/del'); for (const k of ['Home', ...Array<string>(8).fill('ArrowRight'), 'Delete']) await page.keyboard.press(k); await type(page, 'YZ'); await page.waitForTimeout(200); await page.keyboard.press('Enter'); await expect.poll(() => sh(page, 'cat /tmp/del 2>/dev/null')).toBe('abcYZdef');
  await type(page, 'sleep 100'); await page.keyboard.press('Enter'); await page.waitForTimeout(200); await page.keyboard.press('Control+c'); await type(page, 'echo $? > /tmp/code\n'); await expect.poll(() => sh(page, 'cat /tmp/code 2>/dev/null')).toBe('130');
  expect(problems.get(page)).toEqual([]);
});
/** Pixels that differ between PNG files, without the clock at the right of the taskbar. */
const differ = (page: Page, a: string, b: string) => page.evaluate(async ([p, q]) => {
  const px = async (s: string) => { const c = new OffscreenCanvas(1024, 768), g = c.getContext('2d')!; g.drawImage(await createImageBitmap(new Blob([Uint8Array.from(atob(s), (x) => x.charCodeAt(0))])), 0, 0, 1024, 768); return g.getImageData(0, 0, 1024, 768).data; };
  const m = await px(p!), n = await px(q!); let bad = 0, lit = 0; for (let i = 0; i < m.length; i += 4) { const k = i / 4, x = k % 1024, y = (k - x) / 1024; if (x > 960 && y > 730) continue; if ([0, 1, 2].some((j) => Math.abs(m[i + j]! - n[i + j]!) > 6)) bad++; if (m[i]! + m[i + 1]! + m[i + 2]! > 60) lit++; } return { bad, lit };
}, [a, b] as const);
test('the canvas shows exactly what the guest draws, and the desktop looks as approved', async ({ page }) => {
  await open(page); await terminal(page); await page.evaluate(() => window.scuba!.waitForIdle({ quietMs: 300 })); await page.waitForTimeout(100);
  const guest = Buffer.from(await page.evaluate(async () => [...(await window.scuba!.screenshot())])), golden = new URL('../golden/desktop.png', import.meta.url); if (process.env.UPDATE_GOLDEN) writeFileSync(golden, guest);
  const shown = async () => differ(page, guest.toString('base64'), (await page.locator('#screen').screenshot({ scale: 'css' })).toString('base64')); expect((await shown()).lit).toBeGreaterThan(100_000);
  await expect.poll(async () => (await shown()).bad).toBe(0);  // headless WebKit composites only when asked, so its first picture is one frame old
  expect((await differ(page, guest.toString('base64'), readFileSync(golden).toString('base64'))).bad).toBeLessThan(150);  // the text cursor can be in either state
});
test('snapshots: take, go back, undo', async ({ page }) => {
  await open(page); await sh(page, 'echo one > /root/f'); await page.getByRole('button', { name: 'Take snapshot' }).click(); const stop = page.locator('#timeline li button'); await expect(stop).toHaveCount(1);
  await sh(page, 'echo two > /root/f; echo x > /root/later'); await stop.click(); await expect(page.locator('#note')).toContainText('Back at'); expect(await sh(page, 'cat /root/f; ls /root/later 2>&1 | grep -c "No such"')).toBe('one\n1');
  await page.getByRole('button', { name: 'Undo' }).click(); await expect(page.locator('#note')).toContainText('Returned'); expect(await sh(page, 'cat /root/f /root/later')).toBe('two\nx');
});
test('many snapshots push neither a button nor the screen out of the window', async ({ page }) => {
  await open(page); for (let i = 1; i <= 6; i++) { await page.getByRole('button', { name: 'Take snapshot' }).click(); await expect(page.locator('#timeline li')).toHaveCount(i); }
  for (const width of [1280, 1024, 390]) { await page.setViewportSize({ width, height: 844 }); await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('#snap, .actions button, #screen')].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && (b.left < 0 || b.right > innerWidth + 1); }).map((e) => e.id)), `at ${width}`).toEqual([]); }
});
test('restart asks first and then clears everything', async ({ page }) => {
  await open(page); await sh(page, 'echo one > /root/f'); await page.getByRole('button', { name: 'Restart' }).click(); await page.getByRole('button', { name: 'Keep running' }).click(); expect(await sh(page, 'cat /root/f')).toBe('one');
  await page.getByRole('button', { name: 'Restart' }).click(); await page.locator('#confirm').getByRole('button', { name: 'Restart' }).click(); await expect(page.locator('#state')).toHaveText('Starting'); await expect(page.locator('#state')).toHaveText(/Running|frees/, { timeout: 30_000 }); expect(await sh(page, 'ls /root/f 2>&1 | grep -c "No such"')).toBe('1');
});
test('the second visit reads the disk from the browser cache', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'WebKit test profiles have no OPFS. The next test covers the fallback');
  await open(page); const a = await page.evaluate(() => window.scuba!.stats()); expect(a.storage).toBe('opfs'); expect(a.disk.fetchedBytes).toBeGreaterThan(1e6);
  await page.reload(); await expect(page.locator('html[data-ready]')).toBeAttached({ timeout: 40_000 }); const b = await page.evaluate(() => window.scuba!.stats()); expect(b.disk.cacheHits).toBeGreaterThan(20); expect(b.disk.fetchedBytes).toBeLessThan(a.disk.fetchedBytes / 10);
});
test('works without OPFS', async ({ page }) => {
  await page.route('**/app/vm-*.js', async (r) => { const a = await r.fetch(); await r.fulfill({ response: a, body: `navigator.storage.getDirectory = () => Promise.reject(new Error('blocked'));${await a.text()}` }); });
  await open(page); expect((await page.evaluate(() => window.scuba!.stats())).storage).toBe('memory'); expect(await sh(page, 'dd if=/dev/urandom of=/root/big bs=1M count=4 2>/dev/null; sync; echo 3 > /proc/sys/vm/drop_caches; wc -c < /root/big')).toBe('4194304');
});
test('clipboard goes both ways', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'only Chromium lets a test grant clipboard access');
  await open(page); await terminal(page); await page.evaluate(() => navigator.clipboard.writeText('echo "héllo ✓" > /tmp/pasted')); await page.getByRole('button', { name: 'Paste in' }).click(); await page.waitForTimeout(400); await page.keyboard.press('Enter'); await expect.poll(() => sh(page, 'cat /tmp/pasted 2>/dev/null')).toBe('héllo ✓');
  await page.evaluate(() => window.scuba!.exec('printf "from guest" | xclip -selection clipboard')); await page.getByRole('button', { name: 'Copy out' }).click(); await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('from guest');
});
test('reaches an allowed host through the opt-in network, and no other', async ({ page, baseURL }) => {
  await open(page, '?size=1024x768&proxy=/net'); const port = new URL(baseURL!).port; expect(await sh(page, 'ls /sys/class/net | tr "\\n" " "')).toBe('eth0 lo');
  expect(await sh(page, `IP=$(nslookup localhost 10.0.2.3 | awk '/^Address/{a=$NF} END{print a}'); wget -qO- http://$IP:${port}/ | grep -o '<title>.*</title>'; wget -T 2 -qO- http://10.0.2.2:${port}/ 2>&1; wget -T 2 -qO- http://example.com/ 2>&1`)).toMatch(/^<title>scuba-os<\/title>\nwget: .*\nwget: bad address 'example.com'$/);
});
test('explains what is missing without the isolation headers', async ({ page }) => {
  await page.route('**/*', async (r) => { const a = await r.fetch(), h = { ...a.headers() }; delete h['cross-origin-opener-policy']; delete h['cross-origin-embedder-policy']; await r.fulfill({ response: a, headers: h }); });
  await page.goto('/'); await expect(page.locator('#cover')).toContainText('cross-origin isolation'); await expect(page.locator('#state')).toHaveText('Not started');
});
test('says so when an image is missing, and can try again', async ({ page }) => {
  await page.route('**/images/kernel-*', (r) => r.fulfill({ status: 404, body: '' })); await page.goto('/?size=1024x768'); await expect(page.locator('#cover')).toContainText('404'); await page.unroute('**/images/kernel-*'); await page.getByRole('button', { name: 'Try again' }).click(); await expect(page.locator('#state')).toHaveText(/Running|frees/, { timeout: 30_000 });
});

test('a second mouse button works while the first one is down', async ({ page }) => {
  await open(page); await page.evaluate(() => { const v = window.scuba!, old = v.input.bind(v), l: number[][] = []; (window as unknown as { seen: number[][] }).seen = l; v.input = (e) => { for (const x of e) if (x[1] === 1) l.push([x[2], x[3]]); old(e); }; });
  await page.mouse.move(...(await at(page, 600, 300))); await page.mouse.down(); await page.mouse.down({ button: 'right' }); await page.mouse.up({ button: 'right' }); await page.mouse.up();
  await expect.poll(() => page.evaluate(() => (window as unknown as { seen: number[][] }).seen)).toEqual([[0x110, 1], [0x111, 1], [0x111, 0], [0x110, 0]]);
});
test('the keyboard can leave the machine, and reaches Undo', async ({ page }) => {
  await open(page); await sh(page, 'echo one > /root/f'); await page.getByRole('button', { name: 'Take snapshot' }).click(); await sh(page, 'echo two > /root/f'); await page.locator('#timeline li button').click(); await expect(page.locator('#note')).toContainText('Back at');
  await page.locator('#screen').focus(); await expect(page.locator('#state')).toContainText('+Q frees the keyboard'); await page.keyboard.press('Control+Alt+q'); await expect(page.getByRole('button', { name: 'Undo' })).toBeFocused();
  await page.keyboard.press('Enter'); await expect(page.locator('#note')).toContainText('Returned'); expect(await sh(page, 'cat /root/f')).toBe('two');
});
test('an on-screen keyboard that composes words types each word once', async ({ page }) => {
  await open(page); await terminal(page);
  await page.evaluate(() => {
    const t = document.querySelector<HTMLTextAreaElement>('#typing')!, put = (inputType: string, data: string | null) => t.dispatchEvent(new InputEvent('beforeinput', { inputType, data, bubbles: true, cancelable: true }));
    put('insertText', 'echo '); for (const w of ['h', 'he', 'hel', 'help', 'hello']) put('insertCompositionText', w); t.dispatchEvent(new CompositionEvent('compositionend', { data: 'hello' })); put('insertText', ' x'); put('deleteContentBackward', null); put('insertText', '> /tmp/said'); put('insertLineBreak', null);
  }); await expect.poll(() => sh(page, 'cat /tmp/said 2>/dev/null')).toBe('hello');
});
test('a keypad key does what the browser says, with Num Lock on and off and with Shift', async ({ page }) => {
  // Playwright has no Num Lock. Each entry is a key, its meaning when it goes down, and its meaning when it goes up: Shift can change it in between.
  const pad = (...keys: Array<[code: string, down: string, up?: string]>) => page.evaluate((l) => { for (const [code, down, up = down] of l) for (const [t, key] of [['keydown', down], ['keyup', up]] as const) document.querySelector('#screen')!.dispatchEvent(new KeyboardEvent(t, { code, key, bubbles: true, cancelable: true })); }, keys);
  await open(page); await terminal(page); await type(page, 'echo abX'); await pad(['Numpad4', 'ArrowLeft'], ['NumpadDecimal', 'Delete'], ['Numpad3', '3'], ['NumpadDecimal', '.', 'Delete'], ['NumpadDecimal', '.'], ['NumpadDecimal', ','], ['Numpad5', '5']);
  await page.keyboard.press('NumLock'); await pad(['Numpad4', 'ArrowLeft'], ['NumpadDecimal', 'Delete'], ['Numpad6', '6']);
  await page.keyboard.down('Shift'); await pad(['Numpad4', '4'], ['NumpadDecimal', '.']); await page.keyboard.up('Shift'); await type(page, ' > /tmp/pad\n'); await expect.poll(() => sh(page, 'cat /tmp/pad 2>/dev/null')).toBe('ab3..,64.');
});
test('says so when the machine program is missing', async ({ page }) => {
  await page.route('**/app/vm-*.js', (r) => r.fulfill({ status: 404, body: '' })); await page.goto('/?size=1024x768'); await expect(page.locator('#state')).toHaveText('Not started', { timeout: 15_000 }); await expect(page.locator('#cover')).toContainText('Try again');
});
test('only files with a hash in their name are cached for ever', async ({ request }) => {
  const cc = async (p: string) => (await request.get(p)).headers()['cache-control'], page = await (await request.get('/')).text(), js = /app\/page-[0-9a-f]+\.js/.exec(page)![0];
  for (const p of ['/', '/app/scuba.js', '/images/manifest.json']) expect(await cc(p), p).toBe('no-cache'); expect(await cc(`/${js}`)).toBe('public, max-age=31536000, immutable');
});
