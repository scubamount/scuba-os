/** The website: a live machine that can be used, broken and put back, and a page that reads without any of it. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import type { Sandbox } from '../../web/src/sandbox.ts';
declare global { interface Window { scuba?: Sandbox } }
test.use({ baseURL: `http://localhost:${Number(process.env.PORT ?? 8124) + 50}` });
const problems = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const l: string[] = []; problems.set(page, l); page.on('console', (m) => { if ((m.type() === 'error' && !/interactive-widget|chrome:\/\/juggler\//.test(m.text())) || /Content.Security/i.test(m.text())) l.push(m.text()); }); page.on('pageerror', (e) => l.push(String(e))); page.on('request', (r) => { if (!/^(http:\/\/localhost:|data:|blob:)/.test(r.url())) l.push(`request to ${r.url()}`); }); });  // chrome://juggler is the part of Playwright that drives Firefox
test.afterEach(({ page }) => { expect(problems.get(page)).toEqual([]); });
/** For a click in a scene. The tests scroll there by themselves. When a button still moves, the tool would scroll the page to look for it, and the scene would show another moment. */
const HERE = { scroll: 'none' } as const;
const live = (page: Page) => expect(page.locator('#machine[data-live]')).toBeAttached({ timeout: 40_000 });
/** Waits until the scenes have had this much time. A scene counts at most 50 ms for each picture that it draws, so this takes longer on a machine that draws only a few of them. */
const pass = (page: Page, ms: number) => page.evaluate((m) => new Promise<void>((done) => { let last = performance.now(), had = 0; const step = (now: number): void => { had += Math.min(50, Math.max(0, now - last)); last = Math.max(last, now); if (had < m) requestAnimationFrame(step); else done(); }; if (m) requestAnimationFrame(step); else done(); }), ms);
const to = async (page: Page, id: string, share = 0) => { await page.evaluate(([q, s]) => { const e = document.querySelector<HTMLElement>(q as string)!; scrollTo({ top: q === '#floor' && s === 1 ? document.documentElement.scrollHeight : e.getBoundingClientRect().top + scrollY + (s as number) * (e.offsetHeight - innerHeight), behavior: 'instant' }); }, [id, share] as const); await pass(page, 900); };
/** The stage in windows from its start: the middle of the time that each part of the computer has, and the end. */
const PARTS = { screen: 1.475, linux: 2.825, processor: 4.175, memory: 5.525, disk: 6.875 } as const, WHOLE = 8.65;
const stage = async (page: Page, windows: number, wait = 900) => { await page.evaluate((w) => { scrollTo({ top: document.querySelector('#top')!.getBoundingClientRect().top + scrollY + w * innerHeight, behavior: 'instant' }); }, windows); await pass(page, wait); };
/** The climb in windows: the headline comes down, then each round has its time, then the result stands. This is its place at the end of a round. */
const round = (n: number, of = 6) => (1.4 + 0.75 * n) / (2.4 + 0.75 * of);
/** A place in a scene that holds: 0 when it comes to a stand, and 1 when the next part arrives. A small step is played, so it takes a moment. A third of a second after the scroll, the scene plays on by itself to its next result. */
const inside = async (page: Page, scene: string, share: number, wait = 1500) => { await page.evaluate(([q, s]) => { const e = document.querySelector<HTMLElement>(q as string)!, pin = e.querySelector<HTMLElement>('.pin')!, over = Math.min(0, Number.parseFloat(getComputedStyle(e).marginBottom) || 0), way = e.offsetHeight - pin.offsetHeight + over - (over && innerHeight * 0.4); scrollTo({ top: e.getBoundingClientRect().top + scrollY - (Number.parseFloat(getComputedStyle(pin).top) || 0) + (s as number) * way, behavior: 'instant' }); }, [scene, share] as const); await pass(page, wait); };
/** Just before the scene comes to a stand. It waits there at its start, and does not play on. */
const START = -0.02;
/** The undo section after its demonstration. The screen stands there whole, and nothing plays on. */
const AFTER = 0.9;
/** A computer that draws only so many pictures a second. */
const slow = (page: Page, most: number) => page.addInitScript((n) => { const real = window.requestAnimationFrame.bind(window), step = 1000 / n; let q = new Map<number, FrameRequestCallback>(), id = 0, on = false, last = 0; const flush = (t: number): void => { if (t - last < step - 2) { real(flush); return; } last = t; on = false; const now = q; q = new Map(); for (const f of now.values()) f(t); }; window.requestAnimationFrame = (f) => { q.set(++id, f); if (!on) { on = true; real(flush); } return id; }; window.cancelAnimationFrame = (i) => { q.delete(i); }; }, most);
/** The climb and the comparison at their ends, and nothing of them stands still in the window. */
const showsAll = async (page: Page) => { const { end } = JSON.parse(readFileSync(new URL('../../site/climb.json', import.meta.url), 'utf8')); await to(page, '.way'); expect(await page.evaluate(() => [...document.querySelectorAll('.hold > .pin, .way > .pin')].every((e) => getComputedStyle(e).position === 'static'))).toBe(true); await expect(page.locator('.height b')).toHaveText(`${end.times.toLocaleString('en-US')}x`); await expect(page.locator('.rounds > li:not([data-step="2"])')).toHaveCount(1); await to(page, '#race'); await expect(page.locator('.tries i:not([data-on])')).toHaveCount(0); expect(await page.evaluate(() => [...document.querySelectorAll('.branch, .branch .end, .kit > div, .notes > li, .job[data-on] .tell, .job[data-on] .calls button, .won > *')].filter((e) => getComputedStyle(e).opacity !== '1').length), 'each part of each scene can be read').toBe(0); };
/** The lines and the prints need WebGL 2. Without it the page has none of them. */
const drawsLines = (page: Page) => page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));

test('the first screen paints before the machine loads, and the machine then starts by itself', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('h1')).toBeVisible(); await expect(page.locator('#machine img')).toBeVisible(); await live(page);
  const [paint, load] = await page.evaluate(() => [performance.getEntriesByName('first-contentful-paint')[0]!.startTime, Math.min(...performance.getEntriesByType('resource').filter((e) => e.name.includes('/app/vm-')).map((e) => e.startTime))] as const); expect(load).toBeLessThan(Infinity); expect(paint).toBeLessThan(load);  // the machine loads its files in a worker, and this is when that starts
  await expect(page.locator('#live')).toHaveText(/^(Started in [\d,]+ ms,|Running) in this tab$/);
});
test('the machine starts when all its files are here, so a slow network does not count as a slow start', async ({ page }) => {
  await page.route('**/images/**', async (r) => { await new Promise((f) => setTimeout(f, 1500)); await r.continue(); }); await page.goto('/'); await expect(page.locator('#live')).toHaveText('Loading Linux', { timeout: 10_000 }); await live(page);  // the files come one after the other in three steps, so they need more than four seconds
  expect(await page.evaluate(() => window.scuba!.boot_.bootMs)).toBeLessThan(4000);
});
test('a start in a busy moment is repeated when the chart comes near, and the bar shows the best one and says so', async ({ page }) => {
  await page.goto('/'); await live(page); const first = await page.evaluate(() => window.scuba!.boot_.bootMs); await to(page, '#speed'); const says = page.locator('#yours .who'), ms = async () => Number((await page.locator('#yours b').textContent())!.replace(/\D/g, ''));
  if (first <= 500) { await pass(page, 1500); await expect(says).toHaveText('In your browser, now'); expect(await ms()).toBe(Math.round(first)); } else { await expect(says).toHaveText(/^In your browser, best of [23] starts$/, { timeout: 30_000 }); expect(await ms()).toBeLessThanOrEqual(Math.round(first)); expect(await ms()).toBeGreaterThan(50); }
  expect(await page.evaluate(async () => (await window.scuba!.exec('echo ok')).stdout)).toBe('ok\n');  // the visitor's own machine is still the first one
});
test('a visitor can type into the machine, and leave it', async ({ page }) => {
  await page.goto('/'); await live(page);
  await page.mouse.move(900, 500); await page.mouse.wheel(0, 300); await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(200); await page.evaluate(() => scrollTo(0, 0)); await pass(page, 700);  // the wheel belongs to the page until then
  await page.locator('#use').click(HERE); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await pass(page, 600);
  for (const k of ['Enter', 'e', 'c', 'h', 'o', 'Space', 'm', 'e', 'Shift+Period', 'm', 'i', 'n', 'e', 'Enter']) await page.keyboard.press(k); await expect.poll(() => page.evaluate(async () => (await window.scuba!.exec('cat /root/mine')).stdout).catch(() => '')).toBe('me\n');
  const b = (await page.locator('#machine canvas').boundingBox())!; expect(Math.abs(b.width / b.height - 1.5)).toBeLessThan(0.02); await page.mouse.click(b.x + b.width * (300 / 960), b.y + b.height * (100 / 640)); await expect.poll(() => page.evaluate(async () => (await window.scuba!.windows()).find((w) => w.focused)?.title)).toMatch(/Xfe/);
  await page.keyboard.press('Control+Alt+KeyQ'); await expect(page.locator('#done')).toBeHidden(); await expect(page.locator('#use')).toBeFocused();
});
/** The screen print uses warm white (#EFEBDD) and Flame (#FF7839), stored as ABGR words. */
const dots = (page: Page, q: string) => page.evaluate((s) => { const n = { white: 0, flame: 0 }; for (const c of document.querySelectorAll<HTMLCanvasElement>(`${s} .dots`)) if (!c.hidden) for (const v of new Uint32Array(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.buffer)) { if (v === 0xffddebef) n.white++; else if (v === 0xff3978ff) n.flame++; } return n; }, q);
test('the screen is a print until the computer runs, and again when it has stopped', async ({ page }) => {
  await page.goto('/'); await expect.poll(async () => { const d = await dots(page, '#scene'); return d.white > 1000 && d.flame > 100; }, { intervals: [100] }).toBe(true); expect(await page.evaluate(() => { const i = document.querySelector<HTMLImageElement>('#machine > img')!, c = document.querySelector('.dots')!; return [getComputedStyle(i).opacity, i.alt.length > 40, getComputedStyle(c).pointerEvents, c.getAttribute('aria-hidden')]; })).toEqual(['0', true, 'none', 'true']);  // the picture is under its print, and a screen reader still finds it
  await live(page); await expect.poll(async () => (await dots(page, '#scene')).white, { timeout: 15_000 }).toBe(0); expect((await dots(page, '#scene')).flame).toBeGreaterThan(100);  // the lower side of the computer keeps its dots
  await page.evaluate(() => void window.scuba!.exec('poweroff -f').catch(() => {})); await expect(page.locator('#live')).toHaveText(/^The computer stopped/, { timeout: 15_000 }); await expect.poll(async () => (await dots(page, '#scene')).white).toBeGreaterThan(1000);
});
test('the section that breaks the computer has the same print until it runs', async ({ page }) => {
  await page.route('**/images/**', (r) => r.abort()); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); await inside(page, '#undo .hold', AFTER); await expect(page.locator('#slot-undo #machine')).toBeVisible(); await expect.poll(async () => (await dots(page, '#slot-undo')).white).toBeGreaterThan(1000); await expect(page.locator('#slot-undo')).toHaveAttribute('data-off', ''); problems.set(page, []);
});
test('undo brings back a machine without a system', async ({ page }) => {
  await page.goto('/'); await live(page); await inside(page, '#undo .hold', AFTER); await expect(page.locator('#slot-undo #machine')).toBeVisible(); const files = () => page.evaluate(async () => (await window.scuba!.exec('find / -xdev | wc -l')).stdout.trim().split('\n').at(-1)).catch(() => 'nothing'), before = Number(await files()); expect(before).toBeGreaterThan(700);
  await page.locator('#wreck').click(HERE); await expect(page.locator('#result')).toContainText('The guest’s /etc directory is gone', { timeout: 40_000 }); await expect(page.locator('#now')).toHaveAttribute('data-gone', ''); expect(Number.isNaN(Number(await files())) || Number(await files()) < 50).toBe(true);
  await page.locator('#back').click(HERE); await expect(page.locator('#result')).toContainText(/Back in [\d.]+ ms/); await expect(page.locator('#now')).not.toHaveAttribute('data-gone', ''); expect(Number(/Back in ([\d.]+)/.exec((await page.locator('#result').textContent())!)![1])).toBeLessThan(200); expect(Math.abs(Number(await files()) - before)).toBeLessThan(5);
  await to(page, '#top'); await expect(page.locator('#slot-top #machine')).toBeAttached();
});
test('the screen that a visitor puts back stays whole until the scroll goes on, and both places name the same time', async ({ page }) => {
  await page.goto('/'); await live(page); const word = page.locator('#slot-undo .word'), result = page.locator('#result'); await inside(page, '#undo .hold', 0.35); await expect(word).toHaveAttribute('data-says', 'gone');
  await page.locator('#wreck').click(HERE); await expect(result).toContainText('The guest’s /etc directory is gone', { timeout: 40_000 }); await page.locator('#back').click(HERE); await expect(result).toContainText(/Back in [\d.]+/); await pass(page, 1500); await expect(word).not.toHaveAttribute('data-says', 'gone');
  expect(/Back in [\d.]+/.exec((await word.textContent())!)![0]).toBe(/Back in [\d.]+/.exec((await result.textContent())!)![0]); await inside(page, '#undo .hold', 0.25); await expect(word).toHaveAttribute('data-says', 'gone');
});
/** The picture over the screen of the undo section: is it there, how much of the screen does it cover, and does something hang below the screen? */
const melt = (page: Page) => page.evaluate(() => { const c = document.querySelector<HTMLCanvasElement>('.melt')!; if (c.hidden) return { there: false, covers: 0, hangs: false }; const rows = Math.round((document.querySelector('#slot-undo')!.clientHeight / c.clientHeight) * c.height), px = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let over = 0, under = 0; for (let i = 3; i < px.length; i += 4) if (px[i]) { if (i < rows * c.width * 4) over++; else under++; } return { there: true, covers: over / (rows * c.width), hangs: under > 50 }; });
test('the deleted screen runs down and leaves the true one, and its lines gather when it is put back, three times', async ({ page }) => {
  await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await inside(page, '#undo .hold', START); expect((await melt(page)).there).toBe(false);
  for (let i = 0; i < 3; i++) {
    await page.locator('#wreck').click(HERE); await expect(page.locator('#result')).toContainText('The guest’s /etc directory is gone', { timeout: 40_000 }); await expect.poll(async () => (await melt(page)).covers, { intervals: [50] }).toBeGreaterThan(0.9);  // the print of the last good picture
    await expect.poll(async () => { const m = await melt(page); return m.covers < 0.03 && m.hangs; }, { timeout: 20_000 }).toBe(true); expect(await page.evaluate(() => window.scuba!.exec('ls /etc').then((r) => r.exitCode, () => 'no shell'))).not.toBe(0);
    await page.locator('#back').click(HERE); await expect(page.locator('#result')).toContainText(/Back in [\d.]+ ms/); await expect.poll(async () => (await melt(page)).there, { timeout: 10_000 }).toBe(false); expect(await page.evaluate(async () => (await window.scuba!.exec('ls /etc')).exitCode)).toBe(0);
  }
  expect(await page.evaluate(() => { const s = getComputedStyle(document.querySelector('.melt')!); return [s.pointerEvents, document.querySelector('.melt')!.getAttribute('aria-hidden')]; })).toEqual(['none', 'true']);
});
test('lines hide the screen before the machine changes it, also while they still fall', async ({ page }) => {
  await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#undo'); type Wait = { goOn?: (() => void) | undefined; beforeRestore?: string };
  await page.evaluate(() => { const vm = window.scuba!, restore = vm.restore.bind(vm), w = window as Wait; vm.restore = async (id) => { await new Promise<void>((r) => { w.goOn = r; }); w.goOn = undefined; return restore(id); }; });
  for (const wait of [0, 300, 1300, 2600]) {  // the print has not begun, it is whole, its lines fall, only the short ones are left
    await page.evaluate((ms) => {
      const now = document.querySelector('#now')!;
      new MutationObserver((_, o) => {
        if (!now.hasAttribute('data-gone')) return;
        o.disconnect();
        setTimeout(() => {
          (window as Wait).beforeRestore = document.querySelector('#result')!.textContent!;
          document.querySelector<HTMLButtonElement>('#back')!.click();
        }, ms);
      }).observe(now, { attributes: true });
    }, wait);
    await page.locator('#wreck').click(HERE); await page.waitForFunction(() => !!(window as Wait).goOn, null, { timeout: 45_000 });
    expect((await melt(page)).covers, `after ${wait} ms`).toBeGreaterThan(0.9);
    expect(await page.evaluate(() => (window as Wait).beforeRestore)).toContain('The guest’s /etc directory is gone');
    await expect(page.locator('#now')).toHaveAttribute('data-gone', '');
    await expect(page.locator('#result')).toHaveText('Restoring guest memory and disk.');
    await page.evaluate(() => (window as Wait).goOn!()); await expect(page.locator('#result')).toContainText('Back in'); await expect.poll(async () => (await melt(page)).there, { timeout: 10_000 }).toBe(false);
  }
});
test('the lines that stay under the broken screen leave the buttons and the words free', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 680 }); await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#undo'); await page.locator('#wreck').click(HERE); await expect(page.locator('#result')).toContainText('The guest’s /etc directory is gone', { timeout: 40_000 }); await expect.poll(async () => (await melt(page)).hangs, { timeout: 20_000 }).toBe(true); await pass(page, 600);
  const covered = () => page.evaluate(() => { const c = document.querySelector<HTMLCanvasElement>('.melt')!, b = c.getBoundingClientRect(), k = c.width / b.width; return ['#wreck', '#back', '#result'].filter((q) => { const e = document.querySelector(q)!.getBoundingClientRect(), l = Math.max(0, Math.floor((e.left - b.left) * k)), t = Math.max(0, Math.floor((e.top - b.top) * k)), w = Math.min(c.width, Math.ceil((e.right - b.left) * k)) - l, h = Math.min(c.height, Math.ceil((e.bottom - b.top) * k)) - t; return !c.hidden && w > 0 && h > 0 && c.getContext('2d')!.getImageData(l, t, w, h).data.some((v, i) => i % 4 === 3 && v > 0); }); });
  for (const [width, height] of [[390, 680], [844, 390], [820, 1180], [1200, 730]] as const) { await page.setViewportSize({ width, height }); await expect.poll(covered, { message: `${width} x ${height}`, timeout: 10_000 }).toEqual([]); }
});
test('a fast click puts the screen back while it still runs, and a failed restore leaves no lines and can be tried again', async ({ page }) => {
  await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#undo'); await page.locator('#wreck').click(HERE); await expect(page.locator('#back')).not.toHaveAttribute('aria-disabled', 'true', { timeout: 40_000 }); await pass(page, 500); expect((await melt(page)).there).toBe(true);
  await page.locator('#back').click(HERE); await expect(page.locator('#result')).toContainText('Back in'); await page.locator('#wreck').click(HERE); await expect.poll(async () => (await melt(page)).there, { timeout: 10_000 }).toBe(false); await expect(page.locator('#result')).toContainText('The guest’s /etc directory is gone', { timeout: 40_000 }); await expect.poll(async () => (await melt(page)).hangs, { timeout: 20_000 }).toBe(true);
  await page.evaluate(() => { window.scuba!.restore = () => Promise.reject(new Error('That did not work.')); }); await page.locator('#back').click(HERE); await expect(page.locator('#result')).toHaveText('That did not work.'); await expect.poll(async () => (await melt(page)).there, { timeout: 15_000 }).toBe(false);
  await expect(page.locator('#wreck')).toHaveAttribute('aria-disabled', 'true'); await page.evaluate(() => { delete (window.scuba as { restore?: unknown }).restore; }); await page.locator('#back').click(HERE); await expect(page.locator('#result')).toContainText('Back in'); expect(await page.evaluate(async () => (await window.scuba!.exec('ls /etc')).exitCode)).toBe(0);
});
test('the page says "gone" only when it is, and does not type into a program of the visitor', async ({ page }) => {
  await page.goto('/'); await live(page); await page.locator('#use').click(HERE); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await pass(page, 400); await page.keyboard.type('vi notes.txt'); await page.keyboard.press('Enter'); await pass(page, 600); await page.keyboard.press('Control+Alt+KeyQ');
  await to(page, '#undo'); await page.locator('#wreck').focus(); await page.keyboard.press('Enter'); await expect(page.locator('#result')).toContainText('The guest’s /etc directory is gone', { timeout: 40_000 }); await expect(page.locator('#wreck')).toBeFocused(); expect(await page.evaluate(() => window.scuba!.exec('ls /etc').then((r) => r.exitCode, () => 'no shell'))).not.toBe(0);
  await to(page, '#start'); await page.locator('#run').click(); await expect(page.locator('#answer')).toContainText('You deleted the system'); await to(page, '#undo'); await page.locator('#back').click(HERE); await expect(page.locator('#result')).toContainText('Back in');
});
test('the keyboard stays with a visitor who moved on, and one click attaches it once', async ({ page }) => {
  await page.route(/images\/kernel|images\/linux|\.zst$/, async (r) => { await new Promise((f) => setTimeout(f, 2500)); await r.continue().catch(() => {}); });
  await page.goto('/'); await page.locator('#use').click(HERE); await to(page, '#start'); await page.locator('#command').click(); await live(page); await pass(page, 1500); await expect(page.locator('#command')).toBeFocused(); await expect(page.locator('#done')).toBeHidden();
  await to(page, '#top');
  const b = (await page.locator('#machine canvas').boundingBox())!; await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height * 0.9); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await pass(page, 400); await page.keyboard.press('Control+Alt+KeyQ'); await expect(page.locator('#done')).toBeHidden();
  await page.mouse.wheel(0, 400); await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(200);  // nothing of the machine still holds the wheel
});
test('the demonstration never touches the machine again after a visitor used it', async ({ page }) => {
  await page.goto('/'); await live(page); await page.locator('#use').click(HERE); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await pass(page, 300); await page.keyboard.type('echo mine'); await page.keyboard.press('Control+Alt+KeyQ'); await pass(page, 1000);
  await pass(page, 6500); await page.evaluate(() => scrollTo(0, 5000)); await pass(page, 500); await page.evaluate(() => scrollTo(0, 0)); await pass(page, 2500);
  const text = await page.evaluate(async () => { const v = window.scuba!; await v.type(' > /root/line\n'); await v.waitForIdle(); return (await v.exec('cat /root/line')).stdout; });  // the visitor's own half line, and nothing else
  expect(text).toBe('mine\n');
});
for (const url of ['/', '/computer/']) test(`a blocked display takes no input and can be tried again at ${url}`, async ({ page }) => {
  const render = /\/render-.*\.js$/, site = url === '/';
  await page.route(render, (r) => r.abort()); await page.goto(url);
  if (site) await page.locator('#use').click(HERE);
  const status = page.locator(site ? '#live' : '#cover'), ready = page.locator(site ? '#machine[data-live]' : 'html[data-ready]');
  await expect(status).toContainText('The screen did not start.', { timeout: 15_000 });
  await expect(ready).not.toBeAttached();
  if (site) await expect(page.locator('#done')).toBeHidden(); else await expect(page.locator('#snap')).toBeDisabled();
  expect(await page.evaluate(() => !!window.scuba)).toBe(false);
  await page.unroute(render); await page.getByRole('button', { name: 'Try again' }).click();
  await expect(ready).toBeAttached({ timeout: 40_000 }); await expect(page.locator(site ? '#machine canvas' : '#screen')).toBeFocused();
  if (!site) {
    await page.evaluate(() => window.scuba!.exec('st </dev/null >/dev/null 2>&1 &'));
    await expect.poll(() => page.evaluate(async () => (await window.scuba!.windows()).some((w) => w.focused && w.title === 'st'))).toBe(true);
  }
  await page.keyboard.type('echo ok'); await page.keyboard.press('Shift+Period'); await page.keyboard.type('retry'); await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(async () => (await window.scuba!.exec('cat /root/retry')).stdout)).toBe('ok\n');
  problems.set(page, problems.get(page)!.filter((l) => !/ERR_FAILED|render-|Load failed|NetworkError/.test(l)));
});
test('a failed download can be tried again, and a stopped machine makes room for a new one', async ({ page }) => {
  let first = true; await page.route(/images\/manifest\.json/, (r) => { if (first) { first = false; return r.abort(); } return r.continue(); }); await page.goto('/'); await expect(page.locator('#live')).toHaveText('The computer did not start. Try again.', { timeout: 15_000 }); problems.set(page, []);
  await page.locator('#use').click(HERE); await live(page); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await page.keyboard.press('Control+Alt+KeyQ'); await page.evaluate(() => void window.scuba!.exec('poweroff -f').catch(() => {})); await expect(page.locator('#live')).toHaveText(/^The computer stopped/, { timeout: 15_000 }); await expect(page.locator('#machine canvas')).toHaveCount(0);
  await page.locator('#use').click(HERE); await live(page); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); problems.set(page, problems.get(page)!.filter((l) => !/ERR_FAILED|manifest|Load failed|NetworkError/.test(l)));
});
test('a disk that does not load is reported at once', async ({ page }) => {
  await page.route(/images\/root.*\.scz/, (r) => r.abort()); await page.goto('/'); await expect(page.locator('#live')).toHaveText('The computer did not start. Try again.', { timeout: 20_000 }); await page.unroute(/images\/root.*\.scz/); await page.locator('#use').click(HERE); await live(page); problems.set(page, []);
});
test('the keyboard focus never gets lost, and the page says what happened', async ({ page }) => {
  await page.goto('/'); await live(page); const focus = () => page.evaluate(() => document.activeElement!.id || document.activeElement!.tagName);
  await expect(page.locator('#hold')).toBeVisible({ timeout: 10_000 }); await page.locator('#hold').focus(); await page.keyboard.press('Enter'); await expect(page.locator('#hold')).toBeHidden(); expect(await focus()).toBe('use');
  await stage(page, 8.1); await page.locator('#slot-top #machine canvas').click({ position: { x: 200, y: 200 } }); await expect(page.locator('#done')).toBeVisible({ timeout: 15_000 }); await page.keyboard.press('Control+Alt+KeyQ'); await expect(page.locator('#done')).toBeHidden(); expect(await focus()).toBe('machine');
  await to(page, '#start'); await page.locator('#command').fill('poweroff -f'); await page.locator('#run').click(); await expect(page.locator('#answer')).toHaveText(/^The computer stopped/, { timeout: 25_000 });
});
test('a fling over the sessions still plays each step, one after the other', async ({ page }) => {
  await page.goto('/'); await inside(page, '#session', START); await page.evaluate(() => { const seen: string[] = []; Object.assign(window, { seen }); new MutationObserver((l) => { for (const m of l) { const e = m.target as HTMLElement; if (e.hasAttribute('aria-current')) seen.push(`${e.closest<HTMLElement>('.job')!.dataset.job} ${e.dataset.beat}`); } }).observe(document.querySelector('#session')!, { subtree: true, attributes: true, attributeFilter: ['aria-current'] }); });
  await page.evaluate(() => new Promise<void>((done) => { let n = 0; const go = () => { scrollBy({ top: innerHeight * 0.16, behavior: 'instant' }); if (++n < 15) requestAnimationFrame(go); else done(); }; go(); }));  // more than two windows in a quarter of a second
  await expect.poll(() => page.evaluate(() => (window as unknown as { seen: string[] }).seen.slice(0, 8)), { timeout: 12_000 }).toEqual(['risk 1', 'risk 2', 'risk 3', 'risk 4', 'risk 5', 'risk 6', 'risk 7', 'audit 1']);
});
test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('the start button comes back after the computer stopped', async ({ page, browserName }) => {
    test.skip(browserName === 'firefox', 'Firefox has no touch pointer in a test'); await page.goto('/'); test.skip(!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)), 'this browser emulates touch without a coarse pointer');
    await page.locator('#use').click(HERE); await live(page); await expect(page.locator('#use')).toBeHidden(); expect(await page.evaluate(() => scrollY), 'the page stays where it is').toBe(0); await page.evaluate(() => void window.scuba!.exec('poweroff -f').catch(() => {})); await expect(page.locator('#live')).toHaveText(/^The computer stopped/, { timeout: 15_000 }); await expect(page.locator('#use')).toBeVisible();
  });
});
test('the page can be read when its main script does not load', async ({ page }) => {
  await page.route(/app\/site-.*\.js/, (r) => r.abort()); await page.goto('/'); await expect(page.locator('html:not(.js)')).toBeAttached({ timeout: 12_000 }); await expect(page.locator('h1')).toBeVisible(); await expect(page.locator('#parts li:visible')).toHaveCount(5); problems.set(page, []);
});
test('scrolling takes the computer apart and puts it together again, both ways', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); const now = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#parts li')].filter((l) => Number(getComputedStyle(l).opacity) > 0.9).map((l) => l.dataset.part));
  for (const [at, part] of [[0, undefined], ...Object.entries(PARTS).map(([p, w]) => [w, p] as const), [WHOLE, 'all'], [PARTS.linux, 'linux'], [0, undefined]] as const) { await stage(page, at); await expect.poll(now, `at ${at}`).toEqual(part ? [part] : []); }
});
test('the part that the text is about is the real one, and the others are prints', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); const now = () => page.evaluate(() => ({ real: [...document.querySelectorAll<HTMLElement>('.plate')].filter((p) => getComputedStyle(p).visibility === 'visible').map((p) => p.dataset.part), prints: [...document.querySelectorAll<HTMLCanvasElement>('.print')].filter((c) => !c.hidden && c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.some((v) => v)).length }));
  for (const [part, prints] of [['screen', 1], ['linux', 2], ['disk', 1]] as const) { await stage(page, PARTS[part]); await expect.poll(now, `at the ${part}`).toEqual({ real: [part], prints }); } await to(page, '#top', 0); await expect.poll(async () => (await now()).prints).toBe(0); await expect(page.locator('.hang')).toBeVisible();
});
test('no line is left when the parts come out, also in a quick scroll', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await expect(page.locator('.hang')).toBeVisible(); await pass(page, 1200);
  const n = await page.evaluate(() => new Promise<{ lines: number; prints: number; both: number }>((done) => { const all = { lines: 0, prints: 0, both: 0 }, top = document.querySelector<HTMLElement>('#top')!, shows = (q: string) => [...document.querySelectorAll<HTMLElement>(q)].some((c) => !c.hidden); let i = 0; const step = () => { scrollTo({ top: top.offsetTop + Math.min(1, i / 28) * 0.7 * innerHeight, behavior: 'instant' }); const lines = shows('.hang'), prints = shows('.print'); all.lines += Number(lines); all.prints += Number(prints); all.both += Number(lines && prints); if (++i < 100) requestAnimationFrame(step); else done(all); }; requestAnimationFrame(step); }));
  expect(n.lines).toBeGreaterThan(0); expect(n.prints).toBeGreaterThan(0); expect(n.both).toBe(0);
});
test('a part whose picture comes late still gets its print', async ({ page }) => {
  await page.route('**/images/**', (r) => r.abort()); await page.route(/assets\/(bytes|memory)\.png/, async (r) => { await new Promise((f) => setTimeout(f, 4000)); await r.continue().catch(() => {}); }); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await stage(page, PARTS.screen);
  const white = () => page.evaluate(() => { let n = 0; for (const c of document.querySelectorAll<HTMLCanvasElement>('.print')) if (!c.hidden) for (const v of new Uint32Array(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.buffer)) if (v === 0xffffffff) n++; return n; }), first = await white(); expect(first).toBeGreaterThan(100); await expect.poll(white, { timeout: 10_000 }).toBeGreaterThan(first * 1.3); problems.set(page, []);
});
test('the real parts show while the browser takes its graphics away', async ({ page }) => {
  await page.addInitScript(() => { const all = new Set<WebGL2RenderingContext>(), get = HTMLCanvasElement.prototype.getContext; Object.assign(window, { all }); HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: Parameters<typeof get>) { const g = get.apply(this, a); if (g instanceof WebGL2RenderingContext) all.add(g); return g; } as typeof get; });
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await page.evaluate(() => (window as unknown as { all: Set<unknown> }).all.clear()); await stage(page, PARTS.linux);
  const parts = () => page.evaluate(() => [...document.querySelectorAll('.plate')].filter((e) => getComputedStyle(e).visibility === 'visible').length), graphics = (on: boolean) => page.evaluate((v) => { for (const g of (window as unknown as { all: Set<WebGL2RenderingContext> }).all) { const e = g.getExtension('WEBGL_lose_context') ?? (g as unknown as { off: WEBGL_lose_context }).off; Object.assign(g, { off: e }); if (v) e.restoreContext(); else e.loseContext(); } }, on);
  await expect.poll(parts).toBe(1); await graphics(false); await expect.poll(parts).toBe(5); await graphics(true); await expect.poll(parts).toBe(1);
});
test('a step of a session, the contents and the copy buttons work', async ({ page }) => {
  await page.goto('/'); await inside(page, '#session', 0.12); await expect(page.locator('.job[data-on]'), 'the first session plays on to its answer, and rests there').toHaveAttribute('data-beat', 'tell', { timeout: 20_000 }); await page.locator('.job[data-on] .calls button').nth(1).click(HERE); await expect(page.locator('.job[data-on] .calls button').nth(1)).toHaveAttribute('aria-current', 'step'); await expect(page.locator('.job[data-on] .back:visible img')).toHaveAttribute('src', 'assets/agents/risk-3.webp'); await expect(page.locator('.back:visible')).toHaveCount(1); await expect(page.locator('.job[data-on] .calls [aria-current]')).toHaveCount(1); await pass(page, 1800); await expect(page.locator('.job[data-on] .calls button').nth(1), 'a pressed step stays').toHaveAttribute('aria-current', 'step');
  await page.locator('.nav a[href="#size"]').click(); await expect(page.locator('.nav a[aria-current]')).toHaveText('Size');
  await page.setViewportSize({ width: 800, height: 900 }); await pass(page, 300); await page.locator('.menu').focus(); await page.keyboard.press('Enter'); await expect(page.locator('#contents')).toBeVisible(); await page.locator('#contents a[href="#start"]').click(); await expect(page.locator('#contents')).toBeHidden(); await expect.poll(() => page.evaluate(() => Math.abs(document.querySelector('#start')!.getBoundingClientRect().top))).toBeLessThan(80);
  await page.locator('[data-copy=c2]').click(); await expect(page.locator('[data-copy=c2]')).toHaveText(/Copied|Selected/);
  for (const a of await page.locator('a[href^="#"]').all()) expect(await page.locator((await a.getAttribute('href'))!).count(), (await a.getAttribute('href'))!).toBe(1);
});
test('each link at the end, and each link of the contents in a low window, can be reached', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); await to(page, '#floor', 1); expect(await page.locator('#floor a').count()).toBe(14); for (const a of await page.locator('#floor a').all()) await expect(async () => { await a.scrollIntoViewIfNeeded(); expect(await a.evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.left + b.width / 2, b.bottom - 20)); }), (await a.textContent())!).toBe(true); }).toPass({ timeout: 10_000 });  // neither the large name nor a picture lies over a link, and where the page brakes, one step of the scroll can land short
  await page.setViewportSize({ width: 844, height: 390 }); await page.locator('.menu').click(); await page.locator('#contents a').last().scrollIntoViewIfNeeded(); await expect(page.locator('#contents a').last()).toBeInViewport({ ratio: 1 });
});
test('the project strip at the end has one link for each project, from edge to edge, and no name lies under the scrollbar', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); const projects = page.getByRole('navigation', { name: 'Scuba Labs projects' }); expect(await projects.locator('a').evaluateAll((l) => l.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')]))).toEqual([['Scuba OS', 'https://scubaos.pages.dev/', 'page'], ['Scubadive', 'https://scubamount.github.io/scubadive/', null], ['Agent Inflight', 'https://scubamount.github.io/agent-inflight/', null], ['Scuba Replay', 'https://github.com/scubamount/scuba-replay', null], ['Scuba Filter', 'https://github.com/scubamount/scuba-filter', null], ['Model Mesh', 'https://github.com/scubamount/model-mesh', null]]);
  for (const [width, height] of [[1280, 844], [390, 844], [320, 568]] as const) { await page.setViewportSize({ width, height }); await to(page, '#floor', 1); await expect(async () => expect(await page.evaluate(async () => { scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const b = (q: string) => document.querySelector(q)!.getBoundingClientRect(), all = [...document.querySelectorAll('.project-signs a')].map((a) => a.getBoundingClientRect()); const rail = b('.gauge .line').left, names = [...document.querySelectorAll('.project-signs a span')].map((a) => { const r = document.createRange(); r.selectNodeContents(a); return r.getBoundingClientRect().right; }); return { edges: b('.project-signs').left <= 0 && b('.project-signs').right >= innerWidth, names: names.every((x) => x < rail + 9), name: b('.sc-name').right <= rail, links: all.every((r) => r.left >= 0 && r.width > 90 && r.height > 44), end: Math.abs(b('#floor').bottom - innerHeight) < 1 }; }), `at ${width}`).toEqual({ edges: true, names: true, name: true, links: true, end: true })).toPass({ timeout: 10_000 }); }  // the line of the scrollbar is 9 px inside its box
  await page.setViewportSize({ width: 1440, height: 900 }); await to(page, '#floor', 1); expect(await page.evaluate(() => { const bar = document.querySelector('.bar')!.getBoundingClientRect().bottom; return [document.querySelector('#ran')!, ...document.querySelectorAll('.floor ul a')].every((e) => e.getBoundingClientRect().top >= bar); })).toBe(true); await expect(page.locator('.gauge .weight')).toHaveCSS('background-color', 'rgb(239, 235, 221)');  // the sentence and the links are in the window with the name and the signs
});
test('the page comes to rest softly at its end, and simply ends with less motion', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); await to(page, '#floor', 1);
  // how far the last screen still has to move when this much scroll is left
  const left = (px: number) => page.evaluate(async (d) => { scrollTo({ top: document.documentElement.scrollHeight - innerHeight - d, behavior: 'instant' }); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return document.querySelector('#floor')!.getBoundingClientRect().bottom - innerHeight; }, px);
  expect(Math.abs(await left(0))).toBeLessThan(1); const near = await left(120), far = await left(240), before = await left(600), more = await left(700); expect(near).toBeGreaterThan(15); expect(near).toBeLessThan(40); expect(far).toBeLessThan(100); expect(Math.abs(more - before - 100)).toBeLessThan(1);  // slower and slower, and as fast as the scroll before that
  await page.emulateMedia({ reducedMotion: 'reduce' }); expect(await page.evaluate(() => getComputedStyle(document.body).paddingBottom)).toBe('0px'); await pass(page, 300); expect(Math.abs(await left(120) - 120)).toBeLessThan(1);
});
test('a wrong address gets a page with a way back', async ({ page }) => {
  await page.goto('/404.html'); await expect(page.getByRole('heading', { name: 'No page at this address.' })).toBeVisible(); await expect(page.locator('.lost-sign')).toBeVisible(); expect(await page.locator('.lost-sign').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0); await expect(page.getByRole('link', { name: 'Go to the computer' })).toBeInViewport({ ratio: 1 });
  for (const [width, height] of [[320, 568], [390, 844], [844, 390], [1920, 1080]] as const) { await page.setViewportSize({ width, height }); expect(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, document.querySelector('h1')!.getBoundingClientRect().right <= document.querySelector('.hoist')!.getBoundingClientRect().left]), `at ${width}`).toEqual([true, true]); }
});
test('on a phone, no part of the computer leaves the window', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached();
  for (const [part, at] of Object.entries(PARTS)) { await stage(page, at); expect(await page.evaluate(() => [...document.querySelectorAll('.plate .corner, .plate .post')].map((e) => e.getBoundingClientRect()).filter((b) => b.left < 0 || b.right > innerWidth).length), part).toBe(0); }
});
test('each use leads to its own session', async ({ page }) => {
  await page.goto('/'); const links = page.locator('#uses a[data-job]'); expect(await links.count()).toBe(5);
  for (const a of await links.all()) { const id = (await a.getAttribute('data-job'))!; await a.click(); await expect(page.locator('.job:visible')).toHaveCount(1); await expect(page.locator(`.job[data-job=${id}]`)).toBeVisible(); await expect(page.locator(`[data-tab=${id}]`)).toHaveAttribute('aria-pressed', 'true'); await expect(page.locator('.jobs')).toBeInViewport(); }
});
const tab = (page: Page) => page.locator('.jobs [aria-pressed=true]').getAttribute('data-tab'), step = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.job[data-on] .calls button')].findIndex((b) => b.hasAttribute('aria-current')));
test('the sessions follow each other with the scroll, forward and backward, and the scene stands still', async ({ page }) => {
  await page.goto('/'); const beat = () => page.locator('.job[data-on]').getAttribute('data-beat'), at = () => page.locator('#session .pin').evaluate((e) => Math.abs(Math.round(e.getBoundingClientRect().top))), walk = async (shares: number[], last: string) => { const l: string[] = [], note = async () => { const now = (await tab(page))!; if (l.at(-1) !== now) l.push(now); return now; }; for (const s of shares) { await inside(page, '#session', s, 300); await expect(page.locator('.job:visible')).toHaveCount(1); expect(await at()).toBeLessThan(2); await note(); } await expect.poll(note).toBe(last); return l; }, shares = Array.from({ length: 24 }, (_, i) => i / 23);
  await inside(page, '#session', START); expect([await tab(page), await beat(), await step(page)]).toEqual(['risk', 'ask', -1]); expect(await walk(shares, 'sh')).toEqual(['risk', 'audit', 'gui', 'bug', 'sh']); await expect.poll(beat, { timeout: 20_000 }).toBe('tell'); expect(await walk(shares.toReversed(), 'risk')).toEqual(['sh', 'bug', 'gui', 'audit', 'risk']); await inside(page, '#session', START); await expect.poll(beat, { timeout: 20_000 }).toBe('ask');
});
test('a tab goes to its session, and its address leads to it', async ({ page }) => {
  await page.goto('/#demo-sh'); await expect.poll(() => tab(page)).toBe('sh'); await expect(page.locator('.jobs')).toBeInViewport();
  await page.locator('[data-tab=risk]').click(); await expect.poll(() => tab(page)).toBe('risk'); expect(new URL(page.url()).hash).toBe('#demo-risk'); await page.evaluate(() => { location.hash = '#demo-bug'; }); await expect.poll(() => tab(page)).toBe('bug'); await expect(page.locator('.jobs')).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 560 }); await pass(page, 400); await page.locator('[data-tab=audit]').click(); await expect.poll(() => tab(page)).toBe('audit'); await expect(page.locator('.job[data-on] .tell')).toBeVisible();  // in a low window nothing holds, and a tab changes the session in its place
});
test('the climb and the scores on the page are the recorded ones', async ({ page }) => {
  const read = (f: string) => JSON.parse(readFileSync(new URL(`../../site/${f}`, import.meta.url), 'utf8')), climb = read('climb.json'), score = read('score.json'); await page.goto('/');
  await expect(page.locator('.was canvas')).toHaveAttribute('data-n', String(climb.end.times)); await expect(page.locator('.won .now .time')).toHaveText(`${([...climb.end.ms].sort((a: number, b: number) => a - b)[2]! / 1000).toFixed(2)} s`); await expect(page.locator('.rounds > li:not(.sum)')).toHaveCount(climb.generations.length + 1); const all = climb.generations.flatMap((g: { tries: Array<{ verdict: string }> }) => g.tries);
  await expect(page.locator('.rounds ul [data-end]')).toHaveCount(all.length); for (const [k, v] of [['kept', 'kept'], ['wrong', 'wrong']] as const) await expect(page.locator(`.rounds ul [data-end=${k}]`)).toHaveCount(all.filter((t: { verdict: string }) => t.verdict === v).length);
  await expect(page.locator('.table > li')).toHaveCount(score.agents.length); await expect(page.locator('.tries [data-right]')).toHaveCount(score.agents.flatMap((a: { tries: Array<{ passed: boolean }> }) => a.tries).filter((t: { passed: boolean }) => t.passed).length);
});
test('the climb goes up with the scroll and down with it, and the page never scrolls by itself', async ({ page }) => {
  const { end, generations } = JSON.parse(readFileSync(new URL('../../site/climb.json', import.meta.url), 'utf8')), number = page.locator('.height b'), steps = () => page.locator('.rounds > li:not(.sum)').evaluateAll((l) => l.slice(1).map((e) => (e as HTMLElement).dataset.step).join('')), all = (n: number) => String(n).repeat(generations.length), won = generations.findIndex((g: { tries: Array<{ verdict: string }> }) => g.tries.some((t) => t.verdict === 'kept')), mid = round(won + 1, generations.length); await page.goto('/'); await expect(number, 'far away it already stands at its start').toHaveText('1x');  // mid: the end of the first round with a winner
  await inside(page, '.way', START); await expect(number).toHaveText('1x'); await expect(page.locator('.height'), '"1x faster" says nothing').toHaveCSS('opacity', '0'); expect(await steps()).toBe(all(0)); await inside(page, '.way', mid); const half = Number.parseInt((await number.textContent())!.replace(',', ''), 10), place = await page.evaluate(() => scrollY); expect(half).toBeGreaterThan(1); expect(half).toBeLessThanOrEqual(end.times);
  expect((await page.locator('.way > .pin').boundingBox())!.y, 'the scene stands still').toBe(0); await pass(page, 1200); expect(await page.evaluate(() => scrollY)).toBe(place); expect(Number.parseInt((await number.textContent())!.replace(',', ''), 10)).toBe(half);
  await inside(page, '.way', 1); await expect(number).toHaveText(`${end.times.toLocaleString('en-US')}x`); expect(await steps()).toBe(all(2)); await inside(page, '.way', mid); await expect(number).toHaveText(`${half.toLocaleString('en-US')}x`); await inside(page, '.way', START); await expect(number).toHaveText('1x'); expect(await steps()).toBe(all(0));
});
test('each link to a session has an address of its own, Back leads to the place before it, and a reload stays where the reader is', async ({ page }) => {
  await page.goto('/'); const y = () => page.evaluate(() => scrollY), a = page.locator('#uses a[data-job=gui]'); await to(page, '#uses', 0.3); await a.hover(); const was = await y(); await a.click(); await expect.poll(() => tab(page)).toBe('gui'); expect(new URL(page.url()).hash).toBe('#demo-gui');
  await page.goBack(); await expect.poll(async () => Math.abs((await y()) - was)).toBeLessThan(120); expect(new URL(page.url()).hash).toBe(''); await page.goForward(); await expect.poll(() => tab(page)).toBe('gui');
  await to(page, '#score'); const there = await y(); await page.reload(); await pass(page, 1500); expect(Math.abs((await y()) - there)).toBeLessThan(120);
});
test('nothing that a session shows is cut off on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/'); const sizes = await page.evaluate(() => [...document.querySelectorAll('.job')].map((j) => j.querySelectorAll('.calls button').length + 5)), total = sizes.reduce((a, b) => a + b), cut: string[] = [];
  const look = () => page.evaluate(() => { const o = document.querySelector<HTMLElement>('.job[data-on]')!; return { at: `${o.dataset.job} ${[...o.querySelectorAll('.calls button')].findIndex((x) => x.hasAttribute('aria-current')) + 1}`, cut: [...o.querySelectorAll<HTMLElement>('.back[data-on], .calls [aria-current], .ask, .tell')].filter((e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return s.visibility !== 'hidden' && s.opacity !== '0' && r.height > 0 && ((e.matches('.back') && e.scrollHeight > e.clientHeight + 1) || r.bottom > innerHeight + 1 || r.right > innerWidth); }).map((e) => `${o.dataset.job}: ${e.className} ${e.textContent!.trim().slice(0, 30)}`) }; });
  for (const [j, id] of [[1, 'audit'], [3, 'bug'], [4, 'sh']] as const) for (let b = 1; b <= sizes[j]! - 4; b++) {  // each step, and then the answer. A jump from far away shows its place at once. After a third of a second the session would play on
    const want = `${id} ${b < sizes[j]! - 4 ? b : 0}`; let seen = await look(); for (let k = 0; k < 6 && (k === 0 || seen.at !== want); k++) { await page.evaluate(() => { scrollTo({ top: 0, behavior: 'instant' }); }); await pass(page, 80); await inside(page, '#session', ((sizes.slice(0, j).reduce((a, x) => a + x, 0) + b + 0.35) / total) * 0.97, 160); seen = await look(); }
    expect(seen.at).toBe(want); cut.push(...seen.cut);
  }
  expect(cut).toEqual([]);
});
test('whatever the keyboard reaches on its way back can be seen, although the next part lies over the end of each scene', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'there, Tab goes to links only when a setting of the system asks for it'); await page.goto('/'); await to(page, '#speed'); await page.locator('#speed a').last().focus();
  const seen = () => page.evaluate(() => { const e = document.activeElement!, b = e.getBoundingClientRect(); return `${e.tagName} "${e.textContent!.trim().slice(0, 30)}" ${e !== document.body && [[0.5, 0.5], [0.1, 0.5], [0.9, 0.5], [0.5, 0.15], [0.5, 0.85]].some(([x, y]) => { const t = document.elementFromPoint(b.left + x * b.width, b.top + y * b.height); return !!t && e.contains(t); }) ? 'seen' : 'NOT SEEN'}`; });
  for (let i = 0; i < 18; i++) { await page.keyboard.press('Shift+Tab'); await expect.poll(seen, { timeout: 10_000 }).toMatch(/ seen$/); }
});
test('a phone that is turned keeps the reader at the same place', async ({ page }) => {
  const at = (q: string) => page.evaluate((q) => { const b = document.querySelector(q)!.getBoundingClientRect(); return (72 - b.top) / b.height; }, q), wide = { width: 844, height: 390 }, tall = { width: 390, height: 844 }; await page.setViewportSize(tall); await page.goto('/');
  for (const q of ['#copies .hold', '#climb .way', '#score .hold']) { await to(page, q, 0.5); const was = await at(q); await page.setViewportSize(wide); await expect.poll(async () => Math.abs((await at(q)) - was), { message: q }).toBeLessThan(0.03); await pass(page, 500); await page.setViewportSize(tall); await expect.poll(async () => Math.abs((await at(q)) - was), { message: `${q}, turned back` }).toBeLessThan(0.03); await pass(page, 500); }
});
test('in high contrast the marked words can be read, and nothing runs down over the text', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'no such mode there'); await page.emulateMedia({ forcedColors: 'active' }); await page.goto('/'); await to(page, '#size', 0.9);
  expect(await page.evaluate(() => [...document.querySelectorAll('mark')].filter((m) => { const s = getComputedStyle(m); return s.backgroundColor === s.color || s.backgroundColor === 'rgba(0, 0, 0, 0)'; }).map((m) => m.textContent))).toEqual([]); expect(await page.evaluate(() => [...document.querySelectorAll('.pour, .drop, .sc-glow')].filter((e) => getComputedStyle(e).display !== 'none').length)).toBe(0);
});
test('in a low window the climb and the comparison stand at their ends', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 560 }); await page.goto('/'); await showsAll(page); await page.setViewportSize({ width: 1280, height: 720 }); await pass(page, 400); await inside(page, '.way', START); await expect(page.locator('.height b')).toHaveText('1x'); await page.setViewportSize({ width: 844, height: 390 }); await showsAll(page);
});
test('a link to a section under the climb leads there', async ({ page }) => {
  await page.goto('/#score'); await pass(page, 2500); expect(Math.abs((await page.locator('#score').boundingBox())!.y)).toBeLessThan(100);
});
test('each try lands when the clock comes to its second, and the scene plays on by itself when the scroll rests', async ({ page }) => {
  await page.goto('/'); const agents = await page.locator('.table > li').count(), all = await page.locator('.tries i').count(), now = () => page.evaluate(() => { const r = document.querySelector<HTMLElement>('#race')!, [m, s] = [/(\d+) min/, /(\d+) s/].map((e) => Number(e.exec(r.querySelector('.clock b')!.textContent!)?.[1] ?? 0)) as [number, number]; return { t: m * 60 + s, on: [...r.querySelectorAll<HTMLElement>('.tries i')].map((e) => [Number(e.dataset.at), e.hasAttribute('data-on')] as const), done: r.querySelectorAll('li[data-done]').length }; }), fits = (v: Awaited<ReturnType<typeof now>>) => { for (const [s, on] of v.on) if (Math.abs(s - v.t) > 1) expect(on, `the try of ${s} s at ${v.t} s`).toBe(s < v.t); return v; };
  await to(page, '#score', -0.6); await inside(page, '#score .hold', START, 200); const first = fits(await now()); expect(first.done).toBe(0); await inside(page, '#score .hold', 0.25, 600); const half = fits(await now()); expect(half.t).toBeGreaterThan(first.t); expect(half.on.some(([, on]) => !on)).toBe(true);
  const place = await page.evaluate(() => scrollY); await expect.poll(async () => fits(await now()).done, { timeout: 20_000 }).toBe(agents); expect((await now()).on.filter(([, on]) => on)).toHaveLength(all); await pass(page, 700); expect((await now()).done, 'and there it stays').toBe(agents); expect(await page.evaluate(() => scrollY), 'the page itself does not move').toBe(place);
  await inside(page, '#score .hold', 0.8, 900); expect((await now()).done, 'the result stands there for a while').toBe(agents); await inside(page, '#score .hold', START); expect(fits(await now()).done).toBe(0);
});
test('each try lands inside the window, on a phone too', async ({ page }) => {
  for (const [width, height] of [[390, 844], [360, 640], [1024, 768], [1280, 720]] as const) {
    await page.setViewportSize({ width, height }); await page.goto('/'); await inside(page, '#score .hold', 0, 400); const outside: string[] = []; let on = 0;
    for (let s = 0.05; s < 0.8; s += 0.05) { await inside(page, '#score .hold', s, 160); const now = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.tries i[data-on]')].map((e) => { const b = e.closest('.tries')!.getBoundingClientRect(), at = b.top + b.height / 2; return at > 40 && at < innerHeight ? '' : e.dataset.at!; })); on = now.length; outside.push(...now.filter(Boolean)); }
    await expect(page.locator('.tries i:not([data-on])')).toHaveCount(0); expect(outside, `${width} x ${height}, ${on} on the way`).toEqual([]);
  }
});
test('the slow script turns into two copies, and the page tells it forward and backward', async ({ page }) => {
  await page.goto('/'); const scene = '#copies .hold', time = page.locator('.huge b'), beat = () => page.locator('#copies').getAttribute('data-beat'); await inside(page, scene, START); expect(await beat()).toBe('1'); await expect(time).toHaveText('0.0'); await expect(page.locator('.branch').first()).toHaveCSS('opacity', '0');
  await inside(page, scene, 0.01, 0); await expect(time, 'it counts to the end by itself').toHaveText((await time.getAttribute('data-s'))!, { timeout: 20_000 }); await expect(page.locator('.list [data-again]:not([data-at=past])')).toHaveCount(0); await pass(page, 900); expect(await beat(), 'and waits for the scroll').toBe('1'); await inside(page, scene, 0.95, 2600); expect(await beat()).toBe('4'); for (const q of ['.kept .end', '.lost-one .end', '.branch .time >> nth=0']) await expect(page.locator(q)).toHaveCSS('opacity', '1');
  await inside(page, scene, START); expect(await beat()).toBe('1'); await expect(time).toHaveText('0.0');
});
test('the measured time of the slow script stands there from start to end', async ({ page }) => {
  await page.goto('/'); const time = page.locator('.was .time'), says = await time.textContent(); expect(says).toMatch(/^\d\.\d s$/); expect(says).not.toBe('0.0 s'); for (const share of [0, 0.1, 0.4, 1]) { await inside(page, '#climb > .hold', share, 200); await expect(time).toHaveText(says!); }
});
test('the scroll shows the screen running down and coming back, and it never touches the machine', async ({ page }) => {
  await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); const scene = '#undo .hold'; await inside(page, scene, START); expect((await melt(page)).there).toBe(false); const files = () => page.evaluate(async () => (await window.scuba!.exec('ls / | wc -l')).stdout), before = await files();
  await inside(page, scene, 0.18, 550); expect((await melt(page)).there).toBe(true); await expect(page.locator('.word'), 'it runs down by itself').toHaveAttribute('data-says', 'gone', { timeout: 20_000 }); await expect(page.locator('#slot-undo canvas[role=application]')).toBeHidden(); expect(await files()).toBe(before);
  await inside(page, scene, 0.95, 2200); expect((await melt(page)).there).toBe(false); await expect(page.locator('#slot-undo canvas[role=application]')).toBeVisible();
  await inside(page, scene, 0.385, 1800); await page.locator('#wreck').click(HERE); await expect(page.locator('#result')).toContainText('The guest’s /etc directory is gone', { timeout: 40_000 }); await expect(page.locator('#slot-undo canvas[role=application]')).toBeVisible(); await expect(page.locator('.word')).toHaveAttribute('data-says', '');  // from the first press on, the scene shows the real one
});
test('somebody who scrolls fast and without a stop still sees how a scene ends', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here');
  /** Goes through a scene with 2,000 pixels a second. What stands there 150 ms before the next part comes? rate: how many pictures a second this machine drew. */
  const through = (scene: string) => page.evaluate((q) => new Promise<{ melt: boolean; beat: string | undefined; kept: string; rate: number }>((done) => {
    const box = document.querySelector<HTMLElement>(q)!, pin = box.querySelector<HTMLElement>('.pin')!, top = box.getBoundingClientRect().top + scrollY, end = top + box.offsetHeight - pin.offsetHeight - Math.max(0, -parseFloat(getComputedStyle(box).marginBottom) || 0) - 300, from = top - innerHeight; let start = 0, drawn = 0;
    const step = (now: number): void => { start ||= now; drawn++; const y = Math.min(end, from + (now - start) * 2); scrollTo({ top: y, behavior: 'instant' }); if (y < end) requestAnimationFrame(step); else requestAnimationFrame(() => done({ melt: !document.querySelector<HTMLElement>('.melt')!.hidden, beat: document.querySelector<HTMLElement>('#copies')!.dataset.beat, kept: getComputedStyle(document.querySelector('.kept .end')!).opacity, rate: drawn / ((now - start) / 1000) })); }; scrollTo({ top: from, behavior: 'instant' }); setTimeout(() => requestAnimationFrame(step), 600);
  }), scene);
  const undo = await through('#undo .hold'); test.skip(undo.rate < 20, `this machine draws ${Math.round(undo.rate)} pictures a second, and a scene keeps its time from 20 on`);
  expect(undo.melt, 'the computer is back').toBe(false); const copies = await through('#copies .hold'); expect(copies.beat, 'one copy is kept').toBe('4'); expect(Number(copies.kept)).toBeGreaterThan(0.8);
});
test('the line types itself, the marker goes over the tools, and all of it can be read and copied at any moment', async ({ page }) => {
  await page.goto('/'); const scene = '#tools .hold'; await page.evaluate(() => { const seen: number[] = [], e = document.querySelector<HTMLElement>('.typed')!; Object.assign(window, { seen }); new MutationObserver(() => { if (e.hasAttribute('data-typing')) seen.push(Number(e.style.getPropertyValue('--n'))); }).observe(e, { attributes: true }); });
  await inside(page, scene, START); expect(await page.locator('#c5').textContent()).toBe('claude mcp add scuba -- "$PWD/scuba" mcp'); for (const e of await page.locator('.kit > div, .notes > li').all()) await expect(e).toHaveCSS('opacity', '1'); await expect(page.locator('.kit > [data-on]')).toHaveCount(0);
  await inside(page, scene, 0.01, 0); await expect(page.locator('.typed')).not.toHaveAttribute('data-typing', ''); expect(await page.evaluate(() => (window as unknown as { seen: number[] }).seen.filter((n) => n > 0 && n < document.querySelector('.typed')!.textContent!.length).length), 'for a moment, a part of the line stood there').toBeGreaterThan(0); await expect(page.locator('.kit > [data-on]'), 'by itself').toHaveCount(4, { timeout: 20_000 }); await expect(page.locator('.notes > [data-on]')).toHaveCount(3, { timeout: 20_000 });
});
test('when all squares are there the headline says so, and the next part comes up over the scene', async ({ page }) => {
  await page.goto('/'); await to(page, '#size', 0.3); await expect(page.locator('#size')).not.toHaveAttribute('data-done', ''); await to(page, '#size', 0.9); await expect(page.locator('#size')).toHaveAttribute('data-done', ''); await expect(page.locator('#total')).toHaveText('10.6');
  await inside(page, '#score .hold', 1, 900); expect(await page.evaluate(() => document.querySelector('#tools')!.getBoundingClientRect().top - document.querySelector('#tools > .sc-glow')!.clientHeight > innerHeight), 'before that, everything stands there for a while and nothing covers it').toBe(true); await page.evaluate(() => scrollBy({ top: innerHeight * 0.9, behavior: 'instant' })); await pass(page, 300); expect(await page.evaluate(() => [Math.abs(Math.round(document.querySelector('#score .pin')!.getBoundingClientRect().top)), document.elementFromPoint(innerWidth / 2, innerHeight * 0.8)!.closest('section')!.id, getComputedStyle(document.querySelector('#tools > .sc-glow')!).pointerEvents])).toEqual([0, 'tools', 'none']);
});
test('the chart and its four figures stand in the window together', async ({ page }) => {
  for (const [width, height] of [[1512, 790], [1440, 900], [1280, 720]] as const) { await page.setViewportSize({ width, height }); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); await expect(page.locator('.stay[data-both]')).toBeAttached(); await page.evaluate(() => { const e = document.querySelector<HTMLElement>('.stay')!; scrollTo({ top: document.querySelector('.show')!.getBoundingClientRect().bottom + scrollY - e.offsetHeight + 0.75 * (e.offsetHeight - innerHeight), behavior: 'instant' }); }); await pass(page, 900); await expect.poll(() => page.evaluate(() => { const b = (q: string) => document.querySelector(q)!.getBoundingClientRect(); return [b('.chart').top >= b('.bar').bottom, b('.figures').top >= b('.chart').bottom, b('.figures').bottom <= innerHeight]; }), { message: `${width} x ${height}` }).toEqual([true, true, true]); }
});
test('the lines under the orange part end above the next headline', async ({ page }) => {
  for (const [width, height] of [[1512, 790], [1280, 720], [390, 664]] as const) { await page.setViewportSize({ width, height }); await page.goto('/'); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#uses'); expect(await page.evaluate(() => { const drop = document.querySelector('#undo > .drop')!.getBoundingClientRect(), h = document.querySelector('#uses h2')!.getBoundingClientRect(); return [drop.height > 40, drop.bottom <= h.top]; }), `${width} x ${height}`).toEqual([true, true]); }
});
test('no scene stands there with a line of its title cut in half', async ({ page }) => {
  for (const [width, height] of [[390, 664], [390, 844], [412, 780], [1024, 768], [1366, 650], [1440, 900]] as const) {
    await page.setViewportSize({ width, height }); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); await pass(page, 400);
    for (const scene of ['#copies .hold', '#score .hold', '#session', '#undo .hold']) { await inside(page, scene, 0.5, 900); expect(await page.evaluate((q) => { const bar = document.querySelector('.bar')!.getBoundingClientRect().bottom; return [...document.querySelectorAll<HTMLElement>(`${q} :is(h2, .h2, .lead, .jobs)`)].filter((e) => e.checkVisibility({ opacityProperty: true })).map((e) => [e, e.getBoundingClientRect()] as const).filter(([, r]) => r.top < bar - 6 && r.bottom > bar + 6).map(([e]) => e.textContent!.slice(0, 30)); }, scene), `${scene} at ${width} x ${height}`).toEqual([]); }
  }
});
test('while a scene holds, its headline and what it is about stay in the window', async ({ page }) => {
  for (const [width, height] of [[932, 740], [1512, 790], [1280, 690], [390, 844], [768, 1024]] as const) {
    await page.setViewportSize({ width, height }); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); await pass(page, 300);
    for (const scene of ['#copies .hold', '#score .hold', '#climb > .hold', '#tools .hold', '#undo .hold', '.show']) for (const share of [0.02, 0.5, 0.97]) { await inside(page, scene, share, 350);
      expect(await page.evaluate((q) => { const bar = document.querySelector('.bar')!.getBoundingClientRect().bottom, box = document.querySelector(q)!, all = [...box.querySelectorAll<HTMLElement>('h2, .h2')].filter((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true })).map((e) => e.getBoundingClientRect()), chart = box.querySelector('.chart')?.getBoundingClientRect(); return { title: all.length === 0 || all.some((r) => r.top >= bar && r.bottom <= innerHeight), chart: !chart || (chart.top >= bar && chart.bottom <= innerHeight + 8) }; }, scene), `${scene} at ${share}, ${width} x ${height}`).toEqual({ title: true, chart: true }); }
  }
});
test('each part of the computer stands there for more than a window of scroll', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); const now = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#parts li')].filter((l) => Number(getComputedStyle(l).opacity) > 0.9).map((l) => l.dataset.part));
  for (const [part, middle] of Object.entries(PARTS)) for (const at of [middle - 0.52, middle + 0.52]) { await stage(page, at, 600); await expect.poll(now, `${part}, at ${at.toFixed(2)}`).toEqual([part]); }
});
test('the part that breaks the computer comes right after the computer, and the menus have the order of the page', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); expect(await page.evaluate(() => [document.querySelector('#top')!.nextElementSibling!.id, ...['.nav', '#contents'].map((q) => [...document.querySelectorAll<HTMLAnchorElement>(`${q} a[href^="#"]`)].map((a) => document.querySelector<HTMLElement>(a.hash)!).every((e, i, l) => !i || !!(l[i - 1]!.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING)))])).toEqual(['undo', true, true]);
});
test('the headline of the climb comes down beside the rounds, and its text says what happens in each of them', async ({ page }) => {
  const see = () => page.evaluate(() => { const q = (s: string) => document.querySelector<HTMLElement>(`.way ${s}`)!, r = (e: Element) => e.getBoundingClientRect(), shows = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }), h = q('h2'), first = r(h.children[0]!), text = [...q('.story').children].find((e) => e.hasAttribute('data-now'))!, box = r(text), chart = r(q('.stairs')), bar = document.querySelector('.bar')!.getBoundingClientRect().bottom; return { large: first.height, top: first.top - bar, under: first.top >= chart.bottom, right: first.left > innerWidth * 0.4, inside: r(q('.told')).bottom <= innerHeight + 1 && box.bottom <= innerHeight && box.right <= innerWidth, title: shows(h.children[0]!) ? h.textContent!.trim() : q('.sure').textContent!.trim(), lead: shows(q('.lead')), text: shows(text) ? [...text.children].filter(shows).map((e) => e.textContent!.trim()).join(' ') : '', marked: [...text.querySelectorAll('mark')].map((m) => getComputedStyle(m).getPropertyValue('--sc-ink')).join() }; });
  for (const [width, height, beside] of [[932, 740, true], [1512, 790, true], [390, 844, false]] as const) {
    await page.setViewportSize({ width, height }); await page.goto('/'); await expect(page.locator('html.go')).toBeAttached(); const why = await page.locator('.rounds .why').evaluateAll((l) => l.map((e) => e.textContent!.trim())), name = `${width} x ${height}`; expect(why).toHaveLength(7);
    await inside(page, '.way', 0.005, 700); const a = await see(); expect(a, name).toMatchObject({ lead: true, text: '', under: false }); expect(a.top, name).toBeGreaterThan(0); expect(a.top, name).toBeLessThan(80);
    await inside(page, '.way', round(0) - 0.01, 900); const b = await see(); expect(b, name).toMatchObject({ lead: false, under: true, right: beside, inside: true, title: 'Fast, but wrong. Go again.', marked: '100%' }); expect(b.text, name).toContain('Each runs in its own copy of the computer.'); expect(b.large, 'it is smaller there').toBeLessThan(a.large * 0.8);
    for (let i = 1; i <= 6; i++) { await inside(page, '.way', -0.05, 60); await inside(page, '.way', round(i) - 0.004, 900); expect(await see(), `${name}, round ${i}`).toMatchObject({ under: true, inside: true, title: 'Fast, but wrong. Go again.', text: why[i - 1]!, marked: '100%' }); }
    await inside(page, '.way', -0.05, 60); await inside(page, '.way', 0.98, 1100); expect(await see(), name).toMatchObject({ under: true, inside: true, title: 'Fast, and right. Keep it.', text: why[6]!, marked: '100%' }); await inside(page, '.way', -0.05, 60); await inside(page, '.way', 0.005, 900); expect(await see(), name).toMatchObject({ lead: true, text: '', under: false });
  }
});
for (const most of [60, 8]) test(`the first text of the climb waits until the reader scrolls on, at ${most} pictures a second`, async ({ page }) => {
  if (most < 60) await slow(page, most); await page.goto('/'); await inside(page, '.way', 0.03, 2600); await expect(page.locator('.told .lead')).toHaveCSS('opacity', '1'); await expect(page.locator('.told')).not.toHaveAttribute('data-down', '');  // three seconds of reading
  await inside(page, '.way', 0.11, 0); await expect(page.locator('.told'), 'on its way it goes on by itself').toHaveAttribute('data-down', '', { timeout: 20_000 });
});
test('while both places of the computer are in the window, both show its screen', async ({ page }) => {
  await page.goto('/'); await live(page); await page.evaluate(() => scrollTo({ top: document.querySelector('#undo')!.getBoundingClientRect().top + scrollY - innerHeight * 0.62, behavior: 'instant' })); await expect(page.locator('.twin')).toBeVisible();
  await expect.poll(() => page.evaluate(() => { const twin = document.querySelector<HTMLCanvasElement>('.twin')!, px = new Uint32Array(twin.getContext('2d')!.getImageData(0, 0, twin.width, twin.height).data.buffer), d = window.scuba!.display!, from = new Uint32Array(d.memory.buffer, d.offset, d.width * d.height); let same = 0, dark = 0; for (let i = 0; i < px.length; i += 97) { const a = px[i]!, b = from[i]!; same += Number((a & 0xff00) === (b & 0xff00)); dark += Number((a & 0xffffff) === 0); } const n = Math.ceil(px.length / 97); return same / n > 0.98 && dark / n < 0.9 && twin.parentElement !== document.querySelector('#machine')!.parentElement; }), { timeout: 15_000 }).toBe(true);
});
test('the header, the text and the picture say that the computer runs in one and the same moment', async ({ page }) => {
  await page.addInitScript(() => { const seen: string[] = []; Object.assign(window, { seen }); addEventListener('DOMContentLoaded', () => { const m = document.querySelector('#machine')!, note = () => seen.push([m.hasAttribute('data-live'), /in this tab$/.test(document.querySelector('#live')!.textContent!), document.querySelector('#whole')!.textContent].join(' ')); const o = new MutationObserver(note); for (const e of [m, document.querySelector('#live')!, document.querySelector('#whole')!]) o.observe(e, { attributes: true, childList: true, subtree: true }); }); });
  await page.goto('/'); await live(page); await pass(page, 300); expect([...new Set(await page.evaluate(() => (window as unknown as { seen: string[] }).seen))]).toEqual(['false false The computer is back together', 'true true The computer is still running']);
});
test('a reader can take the lesson, get it wrong, get it right, and reset the computer', async ({ page }) => {
  await page.goto('/'); await live(page); await page.locator('#lesson').scrollIntoViewIfNeeded(); await pass(page, 900); const run = (i: number) => page.locator('#lesson ol button').nth(i).click(), said = page.locator('#said'), done = page.locator('#lesson [data-done]');
  await run(0); await expect(said).toContainText('rice 4'); await run(1); await expect(said).toContainText('bread 4'); await run(2); await expect(said).toContainText('Not yet. The list needs coffee in place of tea.'); await expect(done).toHaveCount(2);
  await page.locator('#own').click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type("sed -i 's/tea/coffee/' shop.txt; cat shop.txt"); await page.keyboard.press('Enter'); await expect(said).toContainText('Right. Coffee is on the list.'); await expect(done).toHaveCount(3);
  await page.locator('#reset').click(); await expect(said).toContainText(/Back at the first step, in [\d.,]+ ms/); await expect(done).toHaveCount(0); await run(0); await expect(said).toContainText('tea 3'); await expect(said).toContainText('rice 4');
  await page.locator('#own').fill('sleep 1; cat shop.txt'); await run(2); await page.locator('#lesson ol button').nth(1).click({ force: true }); await expect(said).toContainText('Not yet.', { timeout: 20_000 }); expect(await said.evaluate((e) => [...document.querySelectorAll('#lesson ol > li')].indexOf(e.closest('li')!))).toBe(2);  // one step at a time
});
test('the lesson keeps its first step while the system is deleted', async ({ page }) => {
  await page.goto('/'); await live(page); const run = async (i: number) => { await page.locator('#lesson').scrollIntoViewIfNeeded(); await page.locator('#lesson ol button').nth(i).click(); }, said = page.locator('#said');
  await run(0); await expect(said).toContainText('rice 4'); await run(1); await expect(said).toContainText('bread 4'); await to(page, '#undo'); await page.locator('#wreck').click(HERE); await expect(page.locator('#result')).toContainText('The guest’s /etc directory is gone.', { timeout: 40_000 });
  await page.locator('#reset').scrollIntoViewIfNeeded(); await page.locator('#reset').click(); await expect(said).toHaveText('You deleted the system. Put it back first, in the orange part.'); await to(page, '#undo'); await page.locator('#back').click(HERE); await expect(page.locator('#result')).toContainText('Back in');
  await page.locator('#reset').scrollIntoViewIfNeeded(); await page.locator('#reset').click(); await expect(said).toContainText('Back at the first step'); await run(0); await expect(said).toContainText('rice 4');
});
test('a script that sleeps for an hour does not take an hour', async ({ page }) => {
  await page.goto('/computer/'); const r = await page.evaluate(async () => { const { launch } = await import(new URL('../app/scuba.js', location.href).href) as typeof import('../../web/src/browser.ts'), vm = await launch({ mode: 'shell', clock: 'virtual' }), a = performance.now(), x = await vm.exec('a=$(date +%s); sleep 3600; b=$(date +%s); echo $((b-a))', { timeoutMs: 8_000_000 }); vm.kill(); return { out: x.stdout, ms: performance.now() - a }; }); expect(r.out).toBe('3600\n'); expect(r.ms).toBeLessThan(5000);
});
test('agents get a text of their own', async ({ request }) => { const r = await request.get('/llms.txt'), t = await r.text(); expect(r.status()).toBe(200); expect(t.match(/^- \w+: /gm)!.length).toBeGreaterThanOrEqual(12); expect(t).not.toMatch(/\{\{|NaN|undefined/); });
test('a visitor can change the command in the page and run it', async ({ page }) => {
  await page.goto('/'); await live(page); await to(page, '#start'); const c = page.locator('#command'); await c.scrollIntoViewIfNeeded(); await pass(page, 700);
  await page.locator('#run').click(); await expect(page.locator('#answer')).toContainText(/Exit code 0, in [\d.,]+ ms\s*Linux scuba .*riscv64/);
  await c.click(); await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('echo "<b>$((6*7))</b>"; exit 3'); await page.keyboard.press('Enter'); await expect(page.locator('#answer')).toContainText('Exit code 3'); await expect(page.locator('#answer')).toContainText('<b>42</b>');  // text, never markup
});
test('the numbers are the numbers of this build', async ({ page }) => {
  await page.goto('/'); const s = await page.evaluate(() => (document.querySelector('#squares') as HTMLElement).dataset.squares!.split(' ').map(Number).reduce((a, b) => a + b)); const all = readFileSync(new URL('../../dist-site/index.html', import.meta.url), 'utf8');
  expect(Math.abs(s / 1000 - Number(/<dd>([\d.]+) MB<\/dd>/.exec(all)![1]))).toBeLessThan(0.06); expect(all).not.toMatch(/\{\{|NaN|undefined/);
});
test('fits every width, and never scrolls sideways', async ({ page }) => {
  await page.goto('/'); for (const [w, h] of [[320, 568], [320, 640], [390, 664], [390, 844], [844, 390], [768, 1024], [1280, 720], [1920, 1080], [2560, 1300]] as const) { await page.setViewportSize({ width: w, height: h }); await pass(page, 150); expect(await page.evaluate(() => Math.max(...[...document.querySelectorAll('.intro .side > *')].map((e) => e.getBoundingClientRect().bottom)) - innerHeight), `first screen at ${w} x ${h}`).toBeLessThanOrEqual(0); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${w}`).toBeLessThanOrEqual(0); expect(await page.evaluate(() => Math.max(...[...document.querySelectorAll('h1 i')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right; })) - innerWidth), `headline at ${w}`).toBeLessThan(-16); expect(await page.evaluate(() => Math.max(...[...document.querySelectorAll('.lane:not([hidden])')].map((l) => l.querySelector('.when')!.lastElementChild!.getBoundingClientRect().right - l.getBoundingClientRect().right))), `times at ${w}`).toBeLessThan(1); expect((await page.locator('#squares').boundingBox())!.height, `squares at ${w}`).toBeGreaterThan(110); expect(await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('main p, main dd, main dt, main h1, main h2, main h3, main code, footer p')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > innerWidth + 1 || r.left < -12); }).map((e) => e.textContent!.slice(0, 40))), `${w}`).toEqual([]); }
});
test.describe('without motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });
  test('nothing is pinned or hidden', async ({ page }) => {
    await page.goto('/'); await pass(page, 500); expect(await page.evaluate(() => getComputedStyle(document.querySelector('.stage .pin')!).position)).toBe('relative'); await expect(page.locator('#parts li:visible')).toHaveCount(5); await showsAll(page); expect(await page.evaluate(() => [...document.querySelectorAll('[data-in]')].filter((e) => getComputedStyle(e).opacity !== '1').length)).toBe(0);
    for (const width of [390, 760, 800, 1280]) { await page.setViewportSize({ width, height: 844 }); await pass(page, 150); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${width}`).toBeLessThanOrEqual(0); }
  });
  test('the print of the screen goes at once when the computer runs', async ({ page }) => {
    await page.goto('/'); await expect.poll(async () => (await dots(page, '#scene')).white).toBeGreaterThan(1000); await live(page); await pass(page, 100); expect((await dots(page, '#scene')).white).toBe(0);
  });
  test('the deleted screen is a cut to the true one, with short lines that stand still', async ({ page }) => {
    await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await to(page, '#undo'); await page.locator('#wreck').click(HERE); await expect(page.locator('#result')).toContainText('The guest’s /etc directory is gone', { timeout: 40_000 }); const picture = () => page.evaluate(() => document.querySelector<HTMLCanvasElement>('.melt')!.toDataURL()), a = await melt(page), first = await picture(); expect(a.there && a.hangs && a.covers < 0.03).toBe(true); await pass(page, 700); expect(await picture()).toBe(first);
    await page.locator('#back').click(HERE); await expect(page.locator('#result')).toContainText('Back in'); expect((await melt(page)).there).toBe(false);
  });
});
test('less motion that somebody asks for during the visit counts at once', async ({ page }) => {
  await page.goto('/'); await live(page); test.skip(!(await drawsLines(page)), 'no WebGL 2 here'); await inside(page, '.way', 0.3); await page.emulateMedia({ reducedMotion: 'reduce' }); await showsAll(page); await to(page, '#undo'); await page.locator('#wreck').click(HERE); await expect(page.locator('#result')).toContainText('The guest’s /etc directory is gone', { timeout: 40_000 }); const a = await melt(page); expect(a.there && a.hangs && a.covers < 0.03).toBe(true);
});
test('the picture of the link preview is named by its content, so a new picture has a new address', async ({ page }) => {
  await page.goto('/'); const at = (await page.locator('meta[property="og:image"]').getAttribute('content'))!; expect(at).toMatch(/^assets\/share-[0-9a-f]{12}\.png$/);
  expect(at).toContain(createHash('sha256').update(await (await page.request.get(`/${at}`)).body()).digest('hex').slice(0, 12));
});
test('a link to the computer page has the preview of the front page', async ({ request }) => {
  const tags = async (path: string) => {
    const page = await request.get(path), meta = (await page.text()).match(/<meta (?:property="og:|name="twitter:)[^>]*>/g) ?? [];
    return meta.map((tag) => tag.replace(/((?:og|twitter):image" content=")([^"]+)/, (_, prefix, src) => prefix + new URL(src, page.url()).href));
  };
  const front = await tags('/'); expect(front.join('')).toContain('og:image'); expect(await tags('/computer/')).toEqual(front);
});
test.describe('without scripts', () => {
  test.use({ javaScriptEnabled: false });
  test('every section can be read', async ({ page }) => { await page.goto('/'); for (const h of ['A real Linux computer', 'From nothing to a', 'Break it', 'One square for each kilobyte', 'Give your agent', 'This script is too slow', 'Fast, but wrong', 'Same job', 'Twelve tools', 'One line to start', 'Limits']) await expect(page.locator('h1, h2').filter({ hasText: h })).toBeVisible(); await expect(page.locator('#parts li:visible')).toHaveCount(5); await expect(page.locator('#use')).toBeHidden(); expect(await page.locator('#parts').innerText()).not.toMatch(/one byte|boot log/); });  // the still picture has no plate that is lit
});
