/** Records the pictures of the README from the built site, with its live machine, in real time. Usage: node tools/scripts/readme-media.ts [apart undo agent speed size ...]. Needs dist-site/, the scuba binary, Chromium and ffmpeg. */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
const root = fileURLToPath(new URL('../../', import.meta.url)), out = `${root}docs/media/`, only = process.argv.slice(2), want = (n: string) => !only.length || only.includes(n);
const server = spawn(`${root}native/target/release/scuba`, ['serve', '--dist', `${root}dist-site`, '--listen', '127.0.0.1:0'], { stdio: ['ignore', 'pipe', 'inherit'] }), base = await new Promise<string>((r) => server.stdout.once('data', (d) => r(String(d).split('\n')[0]!)));
const browser = await chromium.launch(); mkdirSync(out, { recursive: true });
/** A page with its machine ready and its own chrome out of the picture. */
async function open(width: number, height: number, scale = 1): Promise<Page> {
  const p = await (await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale })).newPage(); await p.goto(base); await p.waitForSelector('#machine[data-live]', { state: 'attached' });
  await p.evaluate(() => { for (const q of ['.bar', '.gauge', '#intro .acts', '#hold', '#undo .result', '.chart .acts', '#speed .source', '.notes', '#pause']) document.querySelector<HTMLElement>(q)!.style.setProperty('display', 'none', 'important'); const h = document.querySelectorAll('h1 span'); h[h.length - 1]!.textContent = 'in a tab.'; }); return p;
}
const to = (p: Page, id: string, share = 0) => p.evaluate(([q, s]) => { const e = document.querySelector<HTMLElement>(q as string)!; scrollTo({ top: e.getBoundingClientRect().top + scrollY + (s as number) * (e.offsetHeight - innerHeight), behavior: 'instant' }); }, [id, share] as const);
/** Films what `act` does. The browser sends a frame when the picture changes, with its time, so the film has the true speed. */
async function film(name: string, p: Page, o: { width: number; fps: number; colors?: number; crop?: string }, act: () => Promise<void>): Promise<void> {
  const dir = `${root}build/film-${name}/`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); const cdp = await p.context().newCDPSession(p), frames: { f: string; t: number }[] = [];
  cdp.on('Page.screencastFrame', (e) => { const f = `${dir}${String(frames.length).padStart(5, '0')}.png`; writeFileSync(f, Buffer.from(e.data, 'base64')); frames.push({ f, t: e.metadata.timestamp! }); cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {}); });  // the page can close before the last answer
  await cdp.send('Page.startScreencast', { format: 'png' }); await act(); const end = Date.now() / 1000; await cdp.send('Page.stopScreencast');
  writeFileSync(`${dir}list.txt`, frames.map(({ f, t }, i) => `file '${f}'\nduration ${Math.max(0.001, (frames[i + 1]?.t ?? end) - t).toFixed(4)}`).join('\n') + `\nfile '${frames.at(-1)!.f}'\n`);
  const filter = `${o.crop ? `crop=${o.crop},` : ''}fps=${o.fps},scale=${o.width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${o.colors ?? 128}:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', `${dir}list.txt`, '-filter_complex', filter, '-loop', '0', `${out}${name}.gif`]); console.log(name, frames.length, 'frames', (end - frames[0]!.t).toFixed(1), 's', (statSync(`${out}${name}.gif`).size / 1e6).toFixed(2), 'MB');
}
const jobs: Record<string, () => Promise<void>> = {
  apart: async () => { // the computer comes apart, one part at a time
    const p = await open(1200, 750); await to(p, '#top'); await p.waitForTimeout(400); const go = (a: number, b: number, ms: number) => p.evaluate(([x, y, d]) => new Promise<void>((r) => { const e = document.querySelector<HTMLElement>('#top')!, room = e.offsetHeight - innerHeight, t0 = performance.now(); const f = (t: number) => { const k = Math.min(1, (t - t0) / d!), s = k * k * (3 - 2 * k); scrollTo({ top: (x! + (y! - x!) * s) * room, behavior: 'instant' }); if (k < 1) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); }), [a, b, ms]);
    await film('apart', p, { width: 800, fps: 12, colors: 96 }, async () => { await p.waitForTimeout(1600); let at = 0; for (const s of [0.302, 0.43, 0.558, 0.686, 0.814]) { await go(at, s, at ? 420 : 900); at = s; await p.waitForTimeout(1150); } await go(at, 1, 900); await p.waitForTimeout(1300); await go(1, 0.999, 50); });
  },
  undo: async () => { // rm -rf /*, then back
    const p = await open(1200, 700); await p.evaluate(() => { document.querySelector<HTMLElement>('#undo')!.style.minHeight = '104vh'; }); await to(p, '#undo'); await p.waitForTimeout(1200); await p.evaluate(() => { document.querySelector<HTMLElement>('#undo .result')!.style.removeProperty('display'); }); await to(p, '#undo', 0.5); await p.waitForTimeout(300);
    await film('undo', p, { width: 800, fps: 12, colors: 96 }, async () => { await p.waitForTimeout(900); await p.locator('#wreck').click(); await p.waitForFunction(() => document.querySelector('#result')!.textContent!.includes('It is gone'), null, { timeout: 40_000 }); await p.waitForTimeout(2200); await p.locator('#back').click(); await p.waitForTimeout(3200); });
  },
  agent: async () => { // the recorded session, one call after the other
    const p = await open(1200, 760); await to(p, '#agents'); await p.waitForTimeout(1200); await p.evaluate(() => { document.querySelector('#session')!.scrollIntoView({ block: 'center', behavior: 'instant' }); }); const n = await p.locator('.calls button').count(); for (let i = 0; i < n; i++) await p.locator('.calls button').nth(i).click(); await p.locator('.calls button').nth(0).click(); await p.mouse.move(600, 5); await p.evaluate(() => (document.activeElement as HTMLElement).blur()); await p.waitForTimeout(400);
    const b = (await p.locator('#session').boundingBox())!, pad = 24, crop = [b.width + pad * 2, b.height + pad * 2, b.x - pad, b.y - pad].map((v) => Math.max(0, Math.round(v))).join(':');
    await film('agent', p, { width: 900, fps: 6, colors: 96, crop }, async () => { for (let i = 0; i < n; i++) { await p.evaluate((j) => { document.querySelectorAll<HTMLButtonElement>('.calls button')[j]!.click(); }, i); await p.waitForTimeout(i === n - 1 ? 2600 : 1500); } });
  },
  speed: async () => { const p = await open(1200, 800, 2); await to(p, '#speed'); await p.waitForTimeout(2600); await p.evaluate(() => { document.querySelector<HTMLElement>('#yours')!.hidden = true; document.querySelector<HTMLElement>('#chart')!.style.setProperty('--k', '1'); document.querySelectorAll('.ruler span').forEach((e, i) => { e.textContent = `${i * 100}${i === 5 ? ' ms' : ''}`; }); document.querySelector('#speed .lead')!.textContent = 'The light part is Linux up to its shell. The rest is the desktop. Middle of three runs on an Apple M4 Pro.'; const s = document.querySelector<HTMLElement>('#speed')!; s.style.padding = '56px 0 48px'; }); await p.waitForTimeout(1500);
    // each bar must end where the ruler says
    const off = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>('.lane:not([hidden])')].map((l) => { const t = l.querySelector('.track')!.getBoundingClientRect(), b = l.querySelector('.to-desktop')!.getBoundingClientRect(); return Math.abs((b.width / t.width) * 500 - parseFloat(/(\d+) ms/.exec(l.innerText)![1]!)); })); if (off.length !== 4 || off.some((x) => x > 1.5)) throw new Error(`speed bars are off by ${off} ms`);
    await p.locator('#speed').screenshot({ path: `${out}speed.png` }); },
  size: async () => { const p = await open(1200, 700, 2); await to(p, '#size', 1); await p.waitForTimeout(1000); await p.evaluate(() => { document.querySelector<HTMLElement>('#size .pin')!.style.paddingTop = '44px'; dispatchEvent(new Event('resize')); }); await p.waitForTimeout(400); await p.screenshot({ path: `${out}size.png` }); },
};
await Promise.all(Object.entries(jobs).filter(([n]) => want(n)).map(([, f]) => f())); await browser.close(); server.kill();
for (const f of ['speed', 'size']) if (want(f)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', `${out}${f}.png`, '-vf', 'split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=none', '-frames:v', '1', `${root}build/${f}-small.png`]), execFileSync('mv', [`${root}build/${f}-small.png`, `${out}${f}.png`]), console.log(f, (statSync(`${out}${f}.png`).size / 1e3).toFixed(0), 'KB');
