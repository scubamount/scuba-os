/** The website: a live machine that can be used, broken and put back, and a page that reads without any of it. */
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import type { Sandbox } from '../../web/src/sandbox.ts';
declare global { interface Window { scuba?: Sandbox } }
test.use({ baseURL: `http://localhost:${Number(process.env.PORT ?? 8124) + 50}` });
const problems = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const l: string[] = []; problems.set(page, l); page.on('console', (m) => { if (m.type() === 'error' || /Content.Security/i.test(m.text())) l.push(m.text()); }); page.on('pageerror', (e) => l.push(String(e))); page.on('request', (r) => { if (!/^(http:\/\/localhost:|data:|blob:)/.test(r.url())) l.push(`request to ${r.url()}`); }); });
test.afterEach(({ page }) => { expect(problems.get(page)).toEqual([]); });
const live = (page: Page) => expect(page.locator('#machine[data-live]')).toBeAttached({ timeout: 40_000 });
const to = async (page: Page, id: string, share = 0) => { await page.evaluate(([q, s]) => { const e = document.querySelector<HTMLElement>(q as string)!; scrollTo({ top: q === '#floor' && s === 1 ? document.documentElement.scrollHeight : e.getBoundingClientRect().top + scrollY + (s as number) * (e.offsetHeight - innerHeight), behavior: 'instant' }); }, [id, share] as const); await page.waitForTimeout(900); };
/** The climb and the comparison at their ends, and nothing of them stands still in the window. */
const showsAll = async (page: Page) => { const { end } = JSON.parse(readFileSync(new URL('../../site/climb.json', import.meta.url), 'utf8')); await to(page, '.way'); expect(await page.evaluate(() => getComputedStyle(document.querySelector('.climb .pin')!).position)).toBe('static'); await expect(page.locator('.height')).toHaveText(`${end.times.toLocaleString('en-US')}x`); await expect(page.locator('.rounds > li:not([data-step="2"])')).toHaveCount(1); await to(page, '#race'); await expect(page.locator('.tries i:not([data-on])')).toHaveCount(0); };
/** The lines and the prints need WebGL 2. Without it the page has none of them. */
const drawsLines = (page: Page) => page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));

test('the first screen paints before the machine loads, and the machine then starts by itself', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('h1')).toBeVisible(); await expect(page.locator('#machine img')).toBeVisible(); await live(page);
  const [paint, load] = await page.evaluate(() => [performance.getEntriesByName('first-contentful-paint')[0]!.startTime, Math.min(...performance.getEntriesByType('resource').filter((e) => e.name.includes('/app/vm-')).map((e) => e.startTime))] as const); expect(load).toBeLessThan(Infinity); expect(paint).toBeLessThan(load);  // the machine loads its files in a worker, and this is when that starts
  await expect(page.locator('#live')).toHaveText(/^Started in [\d,]+ ms, in this tab$/); await expect(page.locator('#yours b')).toHaveText(/^[\d,]+ ms$/);
});
test('a visitor can type into the machine, and leave it', async ({ page }) => {
  await page.goto('/'); await live(page);
  await page.mouse.move(900, 500); await page.mouse.wheel(0, 300); await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(200); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(700);  // the wheel belongs to the page until then
  await page.locator('#use').click(); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await page.waitForTimeout(600);
  for (const k of ['Enter', 'e', 'c', 'h', 'o', 'Space', 'm', 'e', 'Shift+Period', 'm', 'i', 'n', 'e', 'Enter']) await page.keyboard.press(k); await expect.poll(() => page.evaluate(async () => (await window.scuba!.exec('cat /root/mine')).stdout).catch(() => '')).toBe('me\n');
  const b = (await page.locator('#machine canvas').boundingBox())!; expect(Math.abs(b.width / b.height - 1.5)).toBeLessThan(0.02); await page.mouse.click(b.x + b.width * (300 / 960), b.y + b.height * (100 / 640)); await expect.poll(() => page.evaluate(async () => (await window.scuba!.windows()).find((w) => w.focused)?.title)).toMatch(/Xfe/);
  await page.keyboard.press('Control+Alt+KeyQ'); await expect(page.locator('#done')).toBeHidden(); await expect(page.locator('#use')).toBeFocused();
});
/** The print of the screen while the computer does not run: how many white and how many Flame dots there are in it. */
const dots = (page: Page, q: string) => page.evaluate((s) => { const n = { white: 0, flame: 0 }; for (const c of document.querySelectorAll<HTMLCanvasElement>(`${s} .dots`)) if (!c.hidden) for (const v of new Uint32Array(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.buffer)) { if (v === 0xffffffff) n.white++; else if (v === 0xff3978ff) n.flame++; } return n; }, q);
test('the screen is a print until the computer runs, and again when it has stopped', async ({ page }) => {
  await page.goto('/'); await expect.poll(async () => (await dots(page, '#scene')).white).toBeGreaterThan(1000); expect((await dots(page, '#scene')).flame).toBeGreaterThan(100); expect(await page.evaluate(() => { const i = document.querySelector<HTMLImageElement>('#machine > img')!, c = document.querySelector('.dots')!; return [getComputedStyle(i).opacity, i.alt.length > 40, getComputedStyle(c).pointerEvents, c.getAttribute('aria-hidden')]; })).toEqual(['0', true, 'none', 'true']);  // the picture is under its print, and a screen reader still finds it
  await live(page); await expect.poll(async () => (await dots(page, '#scene')).white, { timeout: 5000 }).toBe(0); expect((await dots(page, '#scene')).flame).toBeGreaterThan(100);  // the lower side of the computer keeps its dots
  await page.evaluate(() => void window.scuba!.exec('poweroff -f').catch(() => {})); await expect(page.locator('#live')).toHaveText(/^The computer stopped/, { timeout: 15_000 }); await expect.poll(async () => (await dots(page, '#scene')).white).toBeGreaterThan(1000);
});
test('the section that breaks the computer has the same print until it runs', async ({ page }) => {
  await page.route('**/images/**', (r) => r.abort()); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); await to(page, '#undo'); await expect(page.locator('#slot-undo #machine')).toBeVisible(); await expect.poll(async () => (await dots(page, '#slot-undo')).white).toBeGreaterThan(1000); await expect(page.locator('#slot-undo')).toHaveAttribute('data-off', ''); problems.set(page, []);
});
test('undo brings back a machine without a system', async ({ page }) => {
  await page.goto('/'); await live(page); await to(page, '#undo'); await expect(page.locator('#slot-undo #machine')).toBeVisible(); const files = () => page.evaluate(async () => (await window.scuba!.exec('find / -xdev | wc -l')).stdout.trim().split('\n').at(-1)).catch(() => 'nothing'), before = Number(await files()); expect(before).toBeGreaterThan(700);
  await page.locator('#wreck').click(); await expect(page.locator('#result')).toContainText('It is gone', { timeout: 40_000 }); await expect(page.locator('#now')).toHaveAttribute('data-gone', ''); expect(Number.isNaN(Number(await files())) || Number(await files()) < 50).toBe(true);
  await page.locator('#back').click(); await expect(page.locator('#result')).toContainText(/Back in [\d.]+ ms/); await expect(page.locator('#now')).not.toHaveAttribute('data-gone', ''); expect(Number(/Back in ([\d.]+)/.exec((await page.locator('#result').textContent())!)![1])).toBeLessThan(200); expect(Math.abs(Number(await files()) - before)).toBeLessThan(5);
  await to(page, '#top'); await expect(page.locator('#slot-top #machine')).toBeAttached();
});
/** The picture over the screen of the undo section: is it there, how much of the screen does it cover, and does something hang below the screen? */
const melt = (page: Page) => page.evaluate(() => { const c = document.querySelector<HTMLCanvasElement>('.melt')!; if (c.hidden) return { there: false, covers: 0, hangs: false }; const rows = Math.round((document.querySelector('#slot-undo')!.clientHeight / c.clientHeight) * c.height), px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let over = 0, under = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) { if (i < rows * c.width * 4) over++; else under++; } return { there: true, covers: over / (rows * c.width), hangs: under > 50 }; });
test('the deleted screen runs down and leaves the true one, and its lines gather when it is put back, three times', async ({ page }) => {
  await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#undo'); expect((await melt(page)).there).toBe(false);
  for (let i = 0; i < 3; i++) {
    await page.locator('#wreck').click(); await expect(page.locator('#result')).toContainText('It is gone', { timeout: 40_000 }); await expect.poll(async () => (await melt(page)).covers, { intervals: [50] }).toBeGreaterThan(0.9);  // the print of the last good picture
    await expect.poll(async () => { const m = await melt(page); return m.covers < 0.03 && m.hangs; }, { timeout: 8000 }).toBe(true); expect(await page.evaluate(() => window.scuba!.exec('ls /etc').then((r) => r.exitCode, () => 'no shell'))).not.toBe(0);
    await page.locator('#back').click(); await expect(page.locator('#result')).toContainText(/Back in [\d.]+ ms/); await expect.poll(async () => (await melt(page)).there, { timeout: 3000 }).toBe(false); expect(await page.evaluate(async () => (await window.scuba!.exec('ls /etc')).exitCode)).toBe(0);
  }
  expect(await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.melt')!); return [s.pointerEvents, document.querySelector('.melt')!.getAttribute('aria-hidden')]; })).toEqual(['none', 'true']);
});
test('lines hide the screen before the machine changes it, also while they still fall', async ({ page }) => {
  await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#undo'); type Wait = { goOn?: (() => void) | undefined };
  await page.evaluate(() => { const vm = window.scuba!, restore = vm.restore.bind(vm), w = window as Wait; vm.restore = async (id) => { await new Promise<void>((r) => { w.goOn = r; }); w.goOn = undefined; return restore(id); }; });
  for (const wait of [300, 1300, 2600]) {  // the print is whole, its lines fall, only the short ones are left
    await page.evaluate((ms) => { new MutationObserver((_, o) => { if (document.querySelector('#now')!.hasAttribute('data-gone')) { o.disconnect(); setTimeout(() => document.querySelector<HTMLButtonElement>('#back')!.click(), ms); } }).observe(document.querySelector('#now')!, { attributes: true }); }, wait);
    await page.locator('#wreck').click(); await page.waitForFunction(() => !!(window as Wait).goOn, null, { timeout: 45_000 }); expect((await melt(page)).covers, `after ${wait} ms`).toBeGreaterThan(0.9); await expect(page.locator('#result')).toContainText('It is gone');
    await page.evaluate(() => (window as Wait).goOn!()); await expect(page.locator('#result')).toContainText('Back in'); await expect.poll(async () => (await melt(page)).there, { timeout: 3000 }).toBe(false);
  }
});
test('a fast click puts the screen back while it still runs, and a failed restore leaves no lines and can be tried again', async ({ page }) => {
  await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#undo'); await page.locator('#wreck').click(); await expect(page.locator('#back')).not.toHaveAttribute('aria-disabled', 'true', { timeout: 40_000 }); await page.waitForTimeout(500); expect((await melt(page)).there).toBe(true);
  await page.locator('#back').click(); await expect(page.locator('#result')).toContainText('Back in'); await page.locator('#wreck').click(); await expect.poll(async () => (await melt(page)).there, { timeout: 3000 }).toBe(false); await expect(page.locator('#result')).toContainText('It is gone', { timeout: 40_000 }); await expect.poll(async () => (await melt(page)).hangs, { timeout: 8000 }).toBe(true);
  await page.evaluate(() => { window.scuba!.restore = () => Promise.reject(new Error('That did not work.')); }); await page.locator('#back').click(); await expect(page.locator('#result')).toHaveText('That did not work.'); await expect.poll(async () => (await melt(page)).there, { timeout: 5000 }).toBe(false);
  await expect(page.locator('#wreck')).toHaveAttribute('aria-disabled', 'true'); await page.evaluate(() => { delete (window.scuba as { restore?: unknown }).restore; }); await page.locator('#back').click(); await expect(page.locator('#result')).toContainText('Back in'); expect(await page.evaluate(async () => (await window.scuba!.exec('ls /etc')).exitCode)).toBe(0);
});
test('the page says "gone" only when it is, and does not type into a program of the visitor', async ({ page }) => {
  await page.goto('/'); await live(page); await page.locator('#use').click(); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await page.waitForTimeout(400); await page.keyboard.type('vi notes.txt'); await page.keyboard.press('Enter'); await page.waitForTimeout(600); await page.keyboard.press('Control+Alt+KeyQ');
  await to(page, '#undo'); await page.locator('#wreck').focus(); await page.keyboard.press('Enter'); await expect(page.locator('#result')).toContainText('It is gone', { timeout: 40_000 }); await expect(page.locator('#wreck')).toBeFocused(); expect(await page.evaluate(() => window.scuba!.exec('ls /etc').then((r) => r.exitCode, () => 'no shell'))).not.toBe(0);
  await to(page, '#start'); await page.locator('#run').click(); await expect(page.locator('#answer')).toContainText('You deleted the system'); await to(page, '#undo'); await page.locator('#back').click(); await expect(page.locator('#result')).toContainText('Back in');
});
test('the keyboard stays with a visitor who moved on, and one click attaches it once', async ({ page }) => {
  await page.route(/images\/kernel|images\/linux|\.zst$/, async (r) => { await new Promise((f) => setTimeout(f, 2500)); await r.continue().catch(() => {}); });
  await page.goto('/'); await page.locator('#use').click(); await to(page, '#start'); await page.locator('#command').click(); await live(page); await page.waitForTimeout(1500); await expect(page.locator('#command')).toBeFocused(); await expect(page.locator('#done')).toBeHidden();
  await to(page, '#top');
  const b = (await page.locator('#machine canvas').boundingBox())!; await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height * 0.9); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await page.waitForTimeout(400); await page.keyboard.press('Control+Alt+KeyQ'); await expect(page.locator('#done')).toBeHidden();
  await page.mouse.wheel(0, 400); await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(200);  // nothing of the machine still holds the wheel
});
test('the demonstration never touches the machine again after a visitor used it', async ({ page }) => {
  await page.goto('/'); await live(page); await page.locator('#use').click(); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await page.waitForTimeout(300); await page.keyboard.type('echo mine'); await page.keyboard.press('Control+Alt+KeyQ'); await page.waitForTimeout(1000);
  await page.waitForTimeout(6500); await page.evaluate(() => scrollTo(0, 5000)); await page.waitForTimeout(500); await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(2500);
  const text = await page.evaluate(async () => { const v = window.scuba!; await v.type(' > /root/line\n'); await v.waitForIdle(); return (await v.exec('cat /root/line')).stdout; });  // the visitor's own half line, and nothing else
  expect(text).toBe('mine\n');
});
test('a failed download can be tried again, and a stopped machine makes room for a new one', async ({ page }) => {
  let first = true; await page.route(/images\/manifest\.json/, (r) => { if (first) { first = false; return r.abort(); } return r.continue(); }); await page.goto('/'); await expect(page.locator('#live')).toHaveText('The computer did not start. Try again.', { timeout: 15_000 }); problems.set(page, []);
  await page.locator('#use').click(); await live(page); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await page.keyboard.press('Control+Alt+KeyQ'); await page.evaluate(() => void window.scuba!.exec('poweroff -f').catch(() => {})); await expect(page.locator('#live')).toHaveText(/^The computer stopped/, { timeout: 15_000 }); await expect(page.locator('#machine canvas')).toHaveCount(0);
  await page.locator('#use').click(); await live(page); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); problems.set(page, problems.get(page)!.filter((l) => !/ERR_FAILED|manifest|Load failed|NetworkError/.test(l)));
});
test('a disk that does not load is reported at once', async ({ page }) => {
  await page.route(/images\/root.*\.scz/, (r) => r.abort()); await page.goto('/'); await expect(page.locator('#live')).toHaveText('The computer did not start. Try again.', { timeout: 20_000 }); await page.unroute(/images\/root.*\.scz/); await page.locator('#use').click(); await live(page); problems.set(page, []);
});
test('the keyboard focus never gets lost, and the page says what happened', async ({ page }) => {
  await page.goto('/'); await live(page); const focus = () => page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName);
  await expect(page.locator('#hold')).toBeVisible({ timeout: 10_000 }); await page.locator('#hold').focus(); await page.keyboard.press('Enter'); await expect(page.locator('#hold')).toBeHidden(); expect(await focus()).toBe('use');
  await to(page, '#top', 1); await page.locator('#machine canvas').click({ position: { x: 200, y: 200 } }); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await page.keyboard.press('Control+Alt+KeyQ'); await expect(page.locator('#done')).toBeHidden(); expect(await focus()).toBe('machine');
  await to(page, '#start'); await page.locator('#command').fill('poweroff -f'); await page.locator('#run').click(); await expect(page.locator('#answer')).toHaveText(/^The computer stopped/, { timeout: 25_000 });
});
test('Play moves the session while the pointer and the focus are on the button', async ({ page }) => {
  await page.goto('/'); await to(page, '#agents'); await page.locator('.job[data-on] .calls button').nth(2).click(); await page.waitForTimeout(3000); await expect(page.locator('.job[data-on] .calls button').nth(2)).toHaveAttribute('aria-current', 'step');
  await page.locator('#pause').click(); await expect(page.locator('#pause')).toHaveText('Pause'); await expect(page.locator('.job[data-on] .calls button').nth(3)).toHaveAttribute('aria-current', 'step'); await expect(page.locator('.job[data-on] .calls button').nth(4)).toHaveAttribute('aria-current', 'step', { timeout: 5000 });
});
test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('the start button comes back after the computer stopped', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox has no touch pointer in a test'); await page.goto('/'); test.skip(!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)), 'this browser emulates touch without a coarse pointer');
    await page.locator('#use').click(); await live(page); await expect(page.locator('#use')).toBeHidden(); await page.evaluate(() => void window.scuba!.exec('poweroff -f').catch(() => {})); await expect(page.locator('#live')).toHaveText(/^The computer stopped/, { timeout: 15_000 }); await expect(page.locator('#use')).toBeVisible();
  });
});
test('the page can be read when its main script does not load', async ({ page }) => {
  await page.route(/app\/site-.*\.js/, (r) => r.abort()); await page.goto('/'); await expect(page.locator('html:not(.js)')).toBeAttached({ timeout: 12_000 }); await expect(page.locator('h1')).toBeVisible(); await expect(page.locator('#parts li:visible')).toHaveCount(5); problems.set(page, []);
});
test('scrolling takes the computer apart and puts it together again, both ways', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); const now = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#parts li')].filter((l) => Number(getComputedStyle(l).opacity) > 0.9).map((l) => l.dataset.part));
  for (const [share, part] of [[0, undefined], [0.3, 'screen'], [0.43, 'linux'], [0.56, 'processor'], [0.69, 'memory'], [0.81, 'disk'], [1, 'all'], [0.43, 'linux'], [0, undefined]] as const) { await to(page, '#top', share); await expect.poll(now, `at ${share}`).toEqual(part ? [part] : []); }
});
test('the part that the text is about is the real one, and the others are prints', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); const now = () => page.evaluate(() => ({ real: [...document.querySelectorAll<HTMLElement>('.plate')].filter((p) => getComputedStyle(p).visibility === 'visible').map((p) => p.dataset.part), prints: [...document.querySelectorAll<HTMLCanvasElement>('.print')].filter((c) => !c.hidden && c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some((v) => v)).length }));
  for (const [share, part, prints] of [[0.3, 'screen', 1], [0.43, 'linux', 2], [0.81, 'disk', 1]] as const) { await to(page, '#top', share); await expect.poll(now, `at ${share}`).toEqual({ real: [part], prints }); } await to(page, '#top', 0); await expect.poll(async () => (await now()).prints).toBe(0); await expect(page.locator('.hang')).toBeVisible();
});
test('no line is left when the parts come out, also in a quick scroll', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await expect(page.locator('.hang')).toBeVisible(); await page.waitForTimeout(1200);
  const n = await page.evaluate(() => new Promise<{ lines: number; prints: number; both: number }>((done) => { const all = { lines: 0, prints: 0, both: 0 }, top = document.querySelector<HTMLElement>('#top')!, shows = (q: string) => [...document.querySelectorAll<HTMLElement>(q)].some((c) => !c.hidden); let i = 0; const step = () => { scrollTo({ top: Math.min(1, i / 28) * 0.21 * (top.offsetHeight - innerHeight), behavior: 'instant' }); const lines = shows('.hang'), prints = shows('.print'); all.lines += Number(lines); all.prints += Number(prints); all.both += Number(lines && prints); if (++i < 100) requestAnimationFrame(step); else done(all); }; requestAnimationFrame(step); }));
  expect(n.lines).toBeGreaterThan(0); expect(n.prints).toBeGreaterThan(0); expect(n.both).toBe(0);
});
test('a part whose picture comes late still gets its print', async ({ page }) => {
  await page.route('**/images/**', (r) => r.abort()); await page.route(/assets\/(bytes|memory)\.png/, async (r) => { await new Promise((f) => setTimeout(f, 4000)); await r.continue().catch(() => {}); }); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#top', 0.3);
  const white = () => page.evaluate(() => { let n = 0; for (const c of document.querySelectorAll<HTMLCanvasElement>('.print')) if (!c.hidden) for (const v of new Uint32Array(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.buffer)) if (v === 0xffffffff) n++; return n; }), first = await white(); expect(first).toBeGreaterThan(100); await expect.poll(white, { timeout: 10_000 }).toBeGreaterThan(first * 1.3); problems.set(page, []);
});
test('the real parts show while the browser takes its graphics away', async ({ page }) => {
  await page.addInitScript(() => { const all = new Set<WebGL2RenderingContext>(), get = HTMLCanvasElement.prototype.getContext; Object.assign(window, { all }); HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: Parameters<typeof get>) { const g = get.apply(this, a); if (g instanceof WebGL2RenderingContext) all.add(g); return g; } as typeof get; });
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await page.evaluate(() => (window as unknown as { all: Set<unknown> }).all.clear()); await to(page, '#top', 0.43);
  const parts = () => page.evaluate(() => [...document.querySelectorAll('.plate')].filter((e) => getComputedStyle(e).visibility === 'visible').length), graphics = (on: boolean) => page.evaluate((v) => { for (const g of (window as unknown as { all: Set<WebGL2RenderingContext> }).all) { const e = g.getExtension('WEBGL_lose_context') ?? (g as unknown as { off: WEBGL_lose_context }).off; Object.assign(g, { off: e }); if (v) e.restoreContext(); else e.loseContext(); } }, on);
  await expect.poll(parts).toBe(1); await graphics(false); await expect.poll(parts).toBe(5); await graphics(true); await expect.poll(parts).toBe(1);
});
test('the agent session, the contents and the copy buttons work', async ({ page }) => {
  await page.goto('/'); await to(page, '#agents'); await page.locator('.job[data-on] .calls button').nth(3).click(); await expect(page.locator('.job[data-on] .back:visible img')).toHaveAttribute('src', 'assets/agents/gui-3.webp'); await expect(page.locator('.back:visible')).toHaveCount(1); await expect(page.locator('.job[data-on] .calls [aria-current]')).toHaveCount(1);
  await page.locator('.nav a[href="#size"]').click(); await expect(page.locator('.nav a[aria-current]')).toHaveText('Size');
  await page.setViewportSize({ width: 800, height: 900 }); await page.locator('.menu').focus(); await page.keyboard.press('Enter'); await expect(page.locator('#contents')).toBeVisible(); await page.locator('#contents a[href="#start"]').click(); await expect(page.locator('#contents')).toBeHidden(); await expect.poll(() => page.evaluate(() => Math.abs(document.querySelector('#start')!.getBoundingClientRect().top))).toBeLessThan(80);
  await page.locator('[data-copy=c2]').click(); await expect(page.locator('[data-copy=c2]')).toHaveText(/Copied|Selected/);
  for (const a of await page.locator('a[href^="#"]').all()) expect(await page.locator((await a.getAttribute('href'))!).count(), (await a.getAttribute('href'))!).toBe(1);
});
test('each link at the end, and each link of the contents in a low window, can be reached', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); await to(page, '#floor', 1); expect(await page.locator('#floor a').count()).toBe(14); for (const a of await page.locator('#floor a').all()) { await a.scrollIntoViewIfNeeded(); expect(await a.evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.left + b.width / 2, b.bottom - 20)); }), (await a.textContent())!).toBe(true); }  // neither the large name nor a picture lies over a link
  await page.setViewportSize({ width: 844, height: 390 }); await page.locator('.menu').click(); await page.locator('#contents a').last().scrollIntoViewIfNeeded(); await expect(page.locator('#contents a').last()).toBeInViewport({ ratio: 1 });
});
test('the crew at the end has one link for each project, from edge to edge, and no name lies under the scrollbar', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); const crew = page.getByRole('navigation', { name: 'Scuba Labs projects' }); expect(await crew.locator('a').evaluateAll((l) => l.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')]))).toEqual([['Scuba OS', 'https://scubaos.pages.dev/', 'page'], ['Scubadive', 'https://scubamount.github.io/scubadive/', null], ['Agent Inflight', 'https://scubamount.github.io/agent-inflight/', null], ['Scuba Replay', 'https://github.com/scubamount/scuba-replay', null], ['Scuba Filter', 'https://github.com/scubamount/scuba-filter', null], ['Model Mesh', 'https://github.com/scubamount/model-mesh', null]]);
  for (const [width, height] of [[1280, 844], [390, 844], [320, 568]] as const) { await page.setViewportSize({ width, height }); await to(page, '#floor', 1); expect(await page.evaluate(async () => { scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const b = (q: string) => document.querySelector(q)!.getBoundingClientRect(), all = [...document.querySelectorAll('.sc-crew a')].map((a) => a.getBoundingClientRect()); const rail = b('.gauge .line').left, names = [...document.querySelectorAll('.sc-crew a')].map((a) => { const r = document.createRange(); r.selectNodeContents(a); return r.getBoundingClientRect().right; }); return { edges: b('.sc-crew').left <= 0 && b('.sc-crew').right >= innerWidth, names: names.every((x) => x < rail + 9), name: b('.sc-name').right <= rail, links: all.every((r) => r.left >= 0 && r.width > 90 && r.height > 44), end: Math.abs(b('#floor').bottom - innerHeight) < 1 }; }), `at ${width}`).toEqual({ edges: true, names: true, name: true, links: true, end: true }); }  // the line of the scrollbar is 9 px inside its box
  await page.setViewportSize({ width: 1440, height: 900 }); await to(page, '#floor', 1); expect(await page.evaluate(() => { const bar = document.querySelector('.bar')!.getBoundingClientRect().bottom; return [document.querySelector('#ran')!, ...document.querySelectorAll('.floor ul a')].every((e) => e.getBoundingClientRect().top >= bar); })).toBe(true); await expect(page.locator('.gauge .weight')).toHaveCSS('background-color', 'rgb(255, 255, 255)');  // the sentence and the links are in the window with the name and the crew
});
test('the page comes to rest softly at its end, and simply ends with less motion', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); await to(page, '#floor', 1); await to(page, '#floor', 1);  // the crew wakes up there, and that changes the height
  // how far the last screen still has to move when this much scroll is left
  const left = (px: number) => page.evaluate(async (d) => { scrollTo({ top: document.documentElement.scrollHeight - innerHeight - d, behavior: 'instant' }); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return document.querySelector('#floor')!.getBoundingClientRect().bottom - innerHeight; }, px);
  expect(Math.abs(await left(0))).toBeLessThan(1); const near = await left(120), far = await left(240), before = await left(600), more = await left(700); expect(near).toBeGreaterThan(15); expect(near).toBeLessThan(40); expect(far).toBeLessThan(100); expect(Math.abs(more - before - 100)).toBeLessThan(1);  // slower and slower, and as fast as the scroll before that
  await page.emulateMedia({ reducedMotion: 'reduce' }); expect(await page.evaluate(() => getComputedStyle(document.body).paddingBottom)).toBe('0px'); await page.waitForTimeout(300); expect(Math.abs(await left(120) - 120)).toBeLessThan(1);
});
test('a wrong address gets a page with a way back', async ({ page }) => {
  await page.goto('/404.html'); await expect(page.getByRole('heading', { name: 'No page at this address.' })).toBeVisible(); await expect(page.locator('.lost .diver')).toHaveAttribute('aria-hidden', 'true'); if (await drawsLines(page)) { await expect(page.locator('.lost .diver canvas')).toBeVisible(); await expect(page.locator('.lost .over')).toBeVisible(); expect(await page.evaluate(() => { const c = document.querySelector('.lost .over')!; return [c.getAttribute('aria-hidden'), getComputedStyle(c).pointerEvents]; })).toEqual(['true', 'none']); } await expect(page.getByRole('link', { name: 'Go to the computer' })).toBeInViewport({ ratio: 1 });
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1920, 1080]] as const) { await page.setViewportSize({ width, height }); expect(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, document.querySelector('h1')!.getBoundingClientRect().right <= document.querySelector('.hoist')!.getBoundingClientRect().left]), `at ${width}`).toEqual([true, true]); }
});
test('on a phone, no part of the computer leaves the window', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached();
  for (const share of [0.3, 0.43, 0.56, 0.69, 0.81]) { await to(page, '#top', share); expect(await page.evaluate(() => [...document.querySelectorAll('.plate .corner, .plate .post')].map((e) => e.getBoundingClientRect()).filter((b) => b.left < 0 || b.right > innerWidth).length), `at ${share}`).toBe(0); }
});
test('each use leads to its own session', async ({ page }) => {
  await page.goto('/'); const links = page.locator('#uses a[data-job]'); expect(await links.count()).toBe(5);
  for (const a of await links.all()) { const id = (await a.getAttribute('data-job'))!; await a.click(); await expect(page.locator('.job:visible')).toHaveCount(1); await expect(page.locator(`.job[data-job=${id}]`)).toBeVisible(); await expect(page.locator(`[data-tab=${id}]`)).toHaveAttribute('aria-pressed', 'true'); await expect(page.locator('.jobs')).toBeInViewport(); }
});
const tab = (page: Page) => page.locator('.jobs [aria-pressed=true]').getAttribute('data-tab'), step = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.job[data-on] .calls button')].findIndex((b) => b.hasAttribute('aria-current')));
test('the sessions follow each other, and the page stands still', async ({ page }) => {
  await page.goto('/'); await to(page, '#agents'); await page.locator('.jobs').evaluate((e) => scrollBy({ top: e.getBoundingClientRect().top - 90, behavior: 'instant' })); const place = () => page.evaluate(() => { const b = document.querySelector('#session')!.getBoundingClientRect(); return [scrollY, Math.round(b.top), Math.round(b.height)]; }), before = await place(); expect(await tab(page)).toBe('gui');
  await expect.poll(() => tab(page), { timeout: 20_000 }).toBe('bug'); expect(await step(page)).toBe(0); await expect(page.locator('.job:visible')).toHaveCount(1); expect(await place()).toEqual(before);
  await page.locator('#session').hover({ position: { x: 300, y: 400 } }); await page.waitForTimeout(400); const held = await step(page); await page.waitForTimeout(3600); expect(await step(page)).toBe(held); await page.mouse.move(2, 200); await expect.poll(() => step(page), { timeout: 5000 }).not.toBe(held);
  await page.locator('.job[data-on] .calls button').nth(0).focus(); await page.locator('#session').hover({ position: { x: 300, y: 400 } }); await page.mouse.move(2, 200); const kept = await step(page); await page.waitForTimeout(3600); expect(await step(page), 'the keyboard still holds it after the pointer has left').toBe(kept);
  await page.locator('#pause').click(); await page.mouse.move(2, 200); const now = await step(page); await page.waitForTimeout(3600); expect(await step(page)).toBe(now);
});
test('a session that the visitor picked stays, and its address leads to it', async ({ page }) => {
  await page.goto('/#demo-sh'); await expect.poll(() => tab(page)).toBe('sh'); await expect(page.locator('.jobs')).toBeInViewport(); await page.locator('[data-tab=sh]').blur(); await page.mouse.move(2, 200);
  await expect.poll(() => step(page), { timeout: 25_000, intervals: [200] }).toBe(4); await expect.poll(() => step(page), { timeout: 9000, intervals: [200] }).toBe(0); expect(await tab(page)).toBe('sh');
  await page.locator('[data-tab=risk]').click(); expect(new URL(page.url()).hash).toBe('#demo-risk'); await page.evaluate(() => { location.hash = '#demo-bug'; }); await expect.poll(() => tab(page)).toBe('bug'); await expect(page.locator('.jobs')).toBeInViewport();
});
test('the climb and the scores on the page are the recorded ones', async ({ page }) => {
  const read = (f: string) => JSON.parse(readFileSync(new URL(`../../site/${f}`, import.meta.url), 'utf8')), climb = read('climb.json'), score = read('score.json'); await page.goto('/');
  await expect(page.locator('.gain b')).toHaveText(climb.end.times.toLocaleString('en-US')); await expect(page.locator('.rounds > li')).toHaveCount(climb.generations.length + 1); const all = climb.generations.flatMap((g: { tries: Array<{ verdict: string }> }) => g.tries);
  await expect(page.locator('.rounds [data-end]')).toHaveCount(all.length); for (const [k, v] of [['kept', 'kept'], ['wrong', 'wrong']] as const) await expect(page.locator(`.rounds [data-end=${k}]`)).toHaveCount(all.filter((t: { verdict: string }) => t.verdict === v).length);
  await expect(page.locator('.table > li')).toHaveCount(score.agents.length); await expect(page.locator('.tries [data-right]')).toHaveCount(score.agents.flatMap((a: { tries: Array<{ passed: boolean }> }) => a.tries).filter((t: { passed: boolean }) => t.passed).length);
});
test('the climb goes up with the scroll and down with it, and the page never scrolls by itself', async ({ page }) => {
  const { end, generations } = JSON.parse(readFileSync(new URL('../../site/climb.json', import.meta.url), 'utf8')), number = page.locator('.height'), steps = () => page.locator('.rounds > li').evaluateAll((l) => l.slice(1).map((e) => (e as HTMLElement).dataset.step).join('')), all = (n: number) => String(n).repeat(generations.length), won = generations.findIndex((g: { tries: Array<{ verdict: string }> }) => g.tries.some((t) => t.verdict === 'kept')), mid = 0.04 + (0.84 * (won + 1)) / generations.length; await page.goto('/'); await expect(number, 'far away it already stands at its start').toHaveText('1x');  // mid: the end of the first round with a winner
  await to(page, '.way'); await expect(number).toHaveText('1x'); expect(await steps()).toBe(all(0)); await to(page, '.way', mid); const half = Number.parseInt((await number.textContent())!.replace(',', ''), 10), place = await page.evaluate(() => scrollY); expect(half).toBeGreaterThan(1); expect(half).toBeLessThanOrEqual(end.times);
  expect((await page.locator('.climb .pin').boundingBox())!.y, 'the scene stands still').toBe(0); await page.waitForTimeout(1200); expect(await page.evaluate(() => scrollY)).toBe(place); expect(Number.parseInt((await number.textContent())!.replace(',', ''), 10)).toBe(half);
  await to(page, '.way', 1); await expect(number).toHaveText(`${end.times.toLocaleString('en-US')}x`); expect(await steps()).toBe(all(2)); await to(page, '.way', mid); await expect(number).toHaveText(`${half.toLocaleString('en-US')}x`); await to(page, '.way'); await expect(number).toHaveText('1x'); expect(await steps()).toBe(all(0));
});
test('in a low window the climb and the comparison stand at their ends', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 }); await page.goto('/'); await showsAll(page); await page.setViewportSize({ width: 1280, height: 720 }); await to(page, '.way'); await expect(page.locator('.height')).toHaveText('1x'); await page.setViewportSize({ width: 844, height: 390 }); await showsAll(page);
});
test('a link to a section under the climb leads there', async ({ page }) => {
  await page.goto('/#score'); await page.waitForTimeout(2500); expect(Math.abs((await page.locator('#score').boundingBox())!.y)).toBeLessThan(100);
});
test('each try lands when the clock comes to its second, and leaves when it goes back', async ({ page }) => {
  await page.goto('/'); const agents = await page.locator('.table > li').count(), all = await page.locator('.tries i').count(), at = async (share: number) => { await page.evaluate((s) => scrollTo({ top: document.querySelector('#race')!.getBoundingClientRect().top + scrollY - s * innerHeight, behavior: 'instant' }), share); await page.waitForTimeout(900); return page.evaluate(() => { const r = document.querySelector<HTMLElement>('#race')!, [m, s] = [/(\d+) min/, /(\d+) s/].map((e) => Number(e.exec(r.querySelector('.clock b')!.textContent!)?.[1] ?? 0)) as [number, number]; return { t: m * 60 + s, on: [...r.querySelectorAll<HTMLElement>('.tries i')].map((e) => [Number(e.dataset.at), e.hasAttribute('data-on')] as const), done: r.querySelectorAll('li[data-done]').length }; }); };
  expect((await at(0.95)).on.filter(([, on]) => on)).toEqual([]); const half = await at(0.45); expect(half.t).toBeGreaterThan(0); for (const [s, on] of half.on) if (Math.abs(s - half.t) > 1) expect(on, `the try of ${s} s at ${half.t} s`).toBe(s < half.t); expect(half.on.some(([, on]) => !on)).toBe(true);
  const last = await at(0.05); expect(last.on.filter(([, on]) => on)).toHaveLength(all); expect(last.done).toBe(agents); const again = await at(0.95); expect(again.on.filter(([, on]) => on)).toEqual([]); expect(again.done).toBe(0);
});
test('each try lands inside the window, on a phone too', async ({ page }) => {
  for (const [width, height] of [[390, 844], [360, 640], [1024, 768], [1280, 720]] as const) {
    await page.setViewportSize({ width, height }); await page.goto('/'); const r = await page.evaluate(async () => {
      const table = document.querySelector<HTMLElement>('#race')!, tries = [...table.querySelectorAll('.tries i')], seen = new Map<Element, boolean>(), from = table.getBoundingClientRect().top + scrollY - innerHeight;
      for (let y = from; y < from + innerHeight + table.offsetHeight && seen.size < tries.length; y += 24) { scrollTo({ top: y, behavior: 'instant' }); for (let i = 0; i < 2; i++) await new Promise((ok) => requestAnimationFrame(ok)); for (const e of tries) if (!seen.has(e) && e.hasAttribute('data-on')) { const b = e.closest('.tries')!.getBoundingClientRect(), at = b.top + b.height / 2; seen.set(e, at > 40 && at < innerHeight + 24); } }
      return { all: tries.length, landed: seen.size, outside: [...seen.values()].filter((v) => !v).length };
    }); expect(r, `${width} x ${height}`).toEqual({ all: r.all, landed: r.all, outside: 0 });
  }
});
test('a reader can take the lesson, get it wrong, get it right, and reset the computer', async ({ page }) => {
  await page.goto('/'); await live(page); await page.locator('#lesson').scrollIntoViewIfNeeded(); await page.waitForTimeout(900); const run = (i: number) => page.locator('#lesson ol button').nth(i).click(), said = page.locator('#said'), done = page.locator('#lesson [data-done]');
  await run(0); await expect(said).toContainText('rice 4'); await run(1); await expect(said).toContainText('bread 4'); await run(2); await expect(said).toContainText('Not yet. The list needs coffee in place of tea.'); await expect(done).toHaveCount(2);
  await page.locator('#own').click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type("sed -i 's/tea/coffee/' shop.txt; cat shop.txt"); await page.keyboard.press('Enter'); await expect(said).toContainText('Right. Coffee is on the list.'); await expect(done).toHaveCount(3);
  await page.locator('#reset').click(); await expect(said).toContainText(/Back at the first step, in [\d.,]+ ms/); await expect(done).toHaveCount(0); await run(0); await expect(said).toContainText('tea 3'); await expect(said).toContainText('rice 4');
  await page.locator('#own').fill('sleep 1; cat shop.txt'); await run(2); await page.locator('#lesson ol button').nth(1).click({ force: true }); await expect(said).toContainText('Not yet.', { timeout: 8000 }); expect(await said.evaluate((e) => [...document.querySelectorAll('#lesson ol > li')].indexOf(e.closest('li')!))).toBe(2);  // one step at a time
});
test('the lesson keeps its first step while the system is deleted', async ({ page }) => {
  await page.goto('/'); await live(page); const run = async (i: number) => { await page.locator('#lesson').scrollIntoViewIfNeeded(); await page.locator('#lesson ol button').nth(i).click(); }, said = page.locator('#said');
  await run(0); await expect(said).toContainText('rice 4'); await run(1); await expect(said).toContainText('bread 4'); await to(page, '#undo'); await page.locator('#wreck').click(); await expect(page.locator('#result')).toContainText('It is gone.', { timeout: 40_000 });
  await page.locator('#reset').scrollIntoViewIfNeeded(); await page.locator('#reset').click(); await expect(said).toHaveText('You deleted the system. Put it back in the section above first.'); await to(page, '#undo'); await page.locator('#back').click(); await expect(page.locator('#result')).toContainText('Back in');
  await page.locator('#reset').scrollIntoViewIfNeeded(); await page.locator('#reset').click(); await expect(said).toContainText('Back at the first step'); await run(0); await expect(said).toContainText('rice 4');
});
test('a script that sleeps for an hour does not take an hour', async ({ page }) => {
  await page.goto('/computer/'); const r = await page.evaluate(async () => { const { launch } = await import(new URL('../app/scuba.js', location.href).href) as typeof import('../../web/src/browser.ts'), vm = await launch({ mode: 'shell', clock: 'virtual' }), a = performance.now(), x = await vm.exec('a=$(date +%s); sleep 3600; b=$(date +%s); echo $((b-a))', { timeoutMs: 8_000_000 }); vm.kill(); return { out: x.stdout, ms: performance.now() - a }; }); expect(r.out).toBe('3600\n'); expect(r.ms).toBeLessThan(5000);
});
test('agents get a text of their own', async ({ request }) => { const r = await request.get('/llms.txt'), t = await r.text(); expect(r.status()).toBe(200); expect(t.match(/^- \w+: /gm)!.length).toBeGreaterThanOrEqual(12); expect(t).not.toMatch(/\{\{|NaN|undefined/); });
test('a visitor can change the command in the page and run it', async ({ page }) => {
  await page.goto('/'); await live(page); await to(page, '#start'); const c = page.locator('#command'); await c.scrollIntoViewIfNeeded(); await page.waitForTimeout(700);
  await page.locator('#run').click(); await expect(page.locator('#answer')).toContainText(/Exit code 0, in [\d.,]+ ms\s*Linux scuba .*riscv64/);
  await c.click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('echo "<b>$((6*7))</b>"; exit 3'); await page.keyboard.press('Enter'); await expect(page.locator('#answer')).toContainText('Exit code 3'); await expect(page.locator('#answer')).toContainText('<b>42</b>');  // text, never markup
});
test('the numbers are the numbers of this build', async ({ page }) => {
  await page.goto('/'); const s = await page.evaluate(() => (document.querySelector('#squares') as HTMLElement).dataset.squares!.split(' ').map(Number).reduce((a, b) => a + b)); const all = readFileSync(new URL('../../dist-site/index.html', import.meta.url), 'utf8');
  expect(Math.abs(s / 1000 - Number(/<dd>([\d.]+) MB<\/dd>/.exec(all)![1]))).toBeLessThan(0.06); expect(all).not.toMatch(/\{\{|NaN|undefined/);
});
test('fits every width, and never scrolls sideways', async ({ page }) => {
  await page.goto('/'); for (const [w, h] of [[320, 568], [320, 640], [390, 664], [390, 844], [844, 390], [768, 1024], [1280, 720], [1920, 1080], [2560, 1300]] as const) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(150); expect(await page.evaluate(() => Math.max(...[...document.querySelectorAll('.intro .side > *')].map((e) => e.getBoundingClientRect().bottom)) - innerHeight), `first screen at ${w} x ${h}`).toBeLessThanOrEqual(0); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${w}`).toBeLessThanOrEqual(0); expect(await page.evaluate(() => Math.max(...[...document.querySelectorAll('h1 i')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right; })) - innerWidth), `headline at ${w}`).toBeLessThan(-16); expect(await page.evaluate(() => Math.max(...[...document.querySelectorAll('.lane:not([hidden])')].map((l) => l.querySelector('.when')!.lastElementChild!.getBoundingClientRect().right - l.getBoundingClientRect().right))), `times at ${w}`).toBeLessThan(1); expect((await page.locator('#squares').boundingBox())!.height, `squares at ${w}`).toBeGreaterThan(110); expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main p, main dd, main dt, main h1, main h2, main h3, main code, footer p')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -12); }).map((e) => e.textContent!.slice(0, 40))), `${w}`).toEqual([]); }
});
test.describe('without motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test('nothing is pinned or hidden', async ({ page }) => {
    await page.goto('/'); await page.waitForTimeout(500); expect(await page.evaluate(() => getComputedStyle(document.querySelector('.stage .pin')!).position)).toBe('relative'); await expect(page.locator('#parts li:visible')).toHaveCount(5); await showsAll(page); expect(await page.evaluate(() => [...document.querySelectorAll('[data-in]')].filter((e) => getComputedStyle(e).opacity !== '1').length)).toBe(0);
    for (const width of [390, 760, 800, 1280]) { await page.setViewportSize({ width, height: 844 }); await page.waitForTimeout(150); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width}`).toBeLessThanOrEqual(0); }
  });
  test('the print of the screen goes at once when the computer runs', async ({ page }) => {
    await page.goto('/'); await expect.poll(async () => (await dots(page, '#scene')).white).toBeGreaterThan(1000); await live(page); await page.waitForTimeout(100); expect((await dots(page, '#scene')).white).toBe(0);
  });
  test('the deleted screen is a cut to the true one, with short lines that stand still', async ({ page }) => {
    await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#undo'); await page.locator('#wreck').click(); await expect(page.locator('#result')).toContainText('It is gone', { timeout: 40_000 }); const picture = () => page.evaluate(() => document.querySelector<HTMLCanvasElement>('.melt')!.toDataURL()), a = await melt(page), first = await picture(); expect(a.there && a.hangs && a.covers < 0.03).toBe(true); await page.waitForTimeout(700); expect(await picture()).toBe(first);
    await page.locator('#back').click(); await expect(page.locator('#result')).toContainText('Back in'); expect((await melt(page)).there).toBe(false);
  });
});
test('less motion that somebody asks for during the visit counts at once', async ({ page }) => {
  await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '.way', 0.3); await page.emulateMedia({ reducedMotion: 'reduce' }); await showsAll(page); await to(page, '#undo'); await page.locator('#wreck').click(); await expect(page.locator('#result')).toContainText('It is gone', { timeout: 40_000 }); const a = await melt(page); expect(a.there && a.hangs && a.covers < 0.03).toBe(true);
});
test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('every section can be read', async ({ page }) => { await page.goto('/'); for (const h of ['A real Linux computer', 'From nothing to a', 'Break it', 'One square for each kilobyte', 'Give your agent', 'One line to start', 'Limits']) await expect(page.locator('h1, h2').filter({ hasText: h })).toBeVisible(); await expect(page.locator('#parts li:visible')).toHaveCount(5); await expect(page.locator('#use')).toBeHidden(); expect(await page.locator('#parts').innerText()).not.toMatch(/one byte|boot log/); });  // the still picture has no plate that is lit
});
