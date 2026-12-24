/** Records the pictures of the README from the built site, with its live machine. Every frame keeps the time at which the browser drew it, so the films have the true speed.
 *  Each picture has a version for wide pages and one for phones, and each film has a still for people who asked for less motion.
 *  Usage: node tools/scripts/readme-media.ts [hero undo agent copies speed size ...]. Needs dist-site/, the scuba binary, Chromium, ffmpeg, cwebp and img2webp. */
import { execFile, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium, type Page } from '@playwright/test';
import { smooth } from './smooth.ts';
const run = promisify(execFile), root = fileURLToPath(new URL('../../', import.meta.url)), out = `${root}docs/media/`, only = process.argv.slice(2);
const server = spawn(`${root}native/target/release/scuba`, ['serve', '--dist', `${root}dist-site`, '--listen', '127.0.0.1:0'], { stdio: ['ignore', 'pipe', 'inherit'] }), base = await new Promise<string>((r) => server.stdout.once('data', (d) => r(String(d).split('\n')[0]!)));
mkdirSync(out, { recursive: true });

/** What a picture in a README does not need: controls that nobody can click, and small text that the README says itself. */
const CSS = `.bar, .gauge, #intro .acts, #hold, #intro .lead, .chart .acts, #pause, .jobs, .stage #parts li p:not(.fact), .chart .yours { display: none !important; }
  .proof { margin-top: 12px !important; } .proof dd { font-size: 40px !important; } .proof div { display: flex !important; flex-direction: column; gap: 2px; padding: 14px 0 !important; } .proof dt { font-size: 19px !important; } .proof dt br { display: none; }
  .parts .fact { font-size: 26px !important; } .parts h2 { font-size: 40px !important; }`;
const PHONE = `.bar, .gauge, #intro .acts, #hold, #intro .lead, .chart .acts, #pause, .jobs, .chart .yours { display: none !important; } .proof { display: grid !important; grid-template-columns: 1fr 1fr 1fr; gap: 12px !important; } .calls .args { display: none !important; } .intro { padding-top: 54px !important; }`;
interface Shot { page: Page; phone: boolean; box: { width: number; height: number }; close: () => Promise<void> }
/** A page with two real pixels for each CSS pixel. The scale is a setting of the browser itself: a screencast ignores the emulated one. `early` comes back before the machine runs. */
async function open(width: number, height: number, turned: boolean, early: boolean, still = false): Promise<Shot> {
  const b = await chromium.launch({ args: [...(turned ? smooth : []), '--force-device-scale-factor=2', `--window-size=${width},${height}`, '--hide-scrollbars'] }), phone = width < 600, page = await (await b.newContext({ viewport: null, bypassCSP: true })).newPage();
  await page.goto(still ? `${base}?still` : base); await page.addStyleTag({ content: phone ? PHONE : CSS }); if (!early) await live(page); await page.evaluate(() => {
    document.querySelectorAll('.proof dt')[1]!.textContent = 'to a desktop';
    // The browser sends a picture only when something moves, and it can lose the last one of a movement. This dot has the colour of the ground and always moves, so every state arrives.
    const d = document.createElement('i'); d.style.cssText = 'position:fixed;z-index:99;right:3px;bottom:3px;width:2px;height:2px;background:#080B0D'; document.body.append(d); setInterval(() => { d.style.translate = d.style.translate === '1px' ? '0px' : '1px'; }, 100);
    dispatchEvent(new Event('resize'));  // the page fits its first screen to what is left on it
  });
  return { page, phone, box: { width, height }, close: () => b.close() };
}
const live = async (p: Page): Promise<number> => { await p.waitForSelector('#machine[data-live]', { state: 'attached', timeout: 40_000 }); return Date.now() / 1000; };
const to = (p: Page, id: string, share = 0) => p.evaluate(([q, s]) => { const e = document.querySelector<HTMLElement>(q as string)!; scrollTo({ top: e.getBoundingClientRect().top + scrollY + (s as number) * (e.offsetHeight - innerHeight), behavior: 'instant' }); }, [id, share] as const);
const area = async (p: Page, q: string) => { const b = (await p.locator(q).boundingBox())!; return { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) }; };
const RAIL = 20;  // the page keeps this much room at the right for its own scrollbar
const kb = (f: string) => `${(statSync(f).size / 1e3).toFixed(0)} KB`;
/** What is almost the ground becomes the ground. The encoder skips a pixel that changes by only a few steps, so without this a headline that fades out leaves a trace. */
const CLEAN = 'split[a][b];[a]drawbox=c=0x080B0D:t=fill[g];[b]colorkey=0x080B0D:0.032:0[k];[g][k]overlay=format=gbrp';
const FLAT = (png: string, id: string) => ['-quiet', '-lossless', '-z', '9', png, '-o', `${out}${id}.webp`];  // a picture of type and flat colours is exact this way, and smaller

/** Films what `act` does. `still` is the share of the film whose frame stands for all of it, unless `act` gives a time for it. `act` can also give the time at which the film starts. */
async function film(name: string, s: Shot, o: { fps: number; q: number; still: number; crop?: { x: number; y: number; width: number; height: number } }, act: () => Promise<{ still?: number; from?: number } | void>): Promise<void> {
  const id = `${name}${s.phone ? '-phone' : ''}`, dir = `${root}build/film-${id}/`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const cdp = await s.page.context().newCDPSession(s.page), frames: { f: string; t: number }[] = [];
  cdp.on('Page.screencastFrame', (e) => { const t = e.metadata.timestamp!, last = frames.at(-1); if (last && t - last.t < 0.9 / o.fps) frames.pop(), rmSync(last.f), frames.push({ f: last.f, t: last.t }); else frames.push({ f: `${dir}${String(frames.length).padStart(5, '0')}.jpg`, t }); writeFileSync(frames.at(-1)!.f, Buffer.from(e.data, 'base64')); cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 96 }); const { still: moment, from = 0 } = (await act()) ?? {}, end = Date.now() / 1000; await cdp.send('Page.stopScreencast');
  const c = o.crop ?? { x: 0, y: 0, ...s.box }, w = s.phone ? 780 : 1600;
  await run('ffmpeg', ['-v', 'error', '-y', '-i', `${dir}%05d.jpg`, '-vf', `crop=${c.width * 2}:${c.height * 2}:${c.x * 2}:${c.y * 2},scale=${w}:-2:flags=lanczos,${CLEAN}`, '-start_number', '0', `${dir}s%05d.png`]);
  const whole = frames.map(({ t }, i) => ({ t, png: `${dir}s${String(i).padStart(5, '0')}.png` })), first = whole.findLastIndex((x) => x.t <= from), all = first > 0 ? [{ ...whole[first]!, t: from }, ...whole.slice(first + 1)] : whole, kept = all.filter(({ png }, i) => !i || !readFileSync(png).equals(readFileSync(all[i - 1]!.png)));  // a picture that is the same as the last one only makes that one longer
  const at = moment ?? kept[0]!.t + o.still * (end - kept[0]!.t), still = kept.findLast((x) => x.t <= at) ?? kept[0]!;
  await Promise.all([run('img2webp', ['-loop', '0', '-kmax', '60', '-lossy', '-q', String(o.q), '-m', '4', ...kept.flatMap(({ t, png }, i) => ['-d', String(Math.max(10, Math.round(((kept[i + 1]?.t ?? end) - t) * 1000))), png]), '-o', `${out}${id}.webp`], { maxBuffer: 1 << 26 }), run('cwebp', ['-quiet', '-q', '84', still.png, '-o', `${out}${id}-still.webp`])]);
  console.log(id, `${w} px`, kept.length, 'frames', (end - kept[0]!.t).toFixed(1), 's', kb(`${out}${id}.webp`), 'still', kb(`${out}${id}-still.webp`));
}

/** `still`: the page as people see it who asked for less motion, so that each scene stands at its end. */
const scenes: Record<string, { wide: [number, number]; phone: [number, number]; still?: true; shoot: (s: Shot) => Promise<void> }> = {
  // The print falls away when the machine runs. Then the computer comes apart, one part at a time, and goes together again.
  hero: { wide: [1200, 720], phone: [390, 640], shoot: async (s) => {
    const p = s.page; await to(p, '#top'); await p.waitForTimeout(500);
    const go = (a: number, b: number, ms: number) => p.evaluate(([x, y, d]) => new Promise<void>((r) => { const e = document.querySelector<HTMLElement>('#top')!, room = e.offsetHeight - innerHeight, t0 = performance.now(); const f = (t: number) => { const k = Math.min(1, (t - t0) / d!), v = k * k * (3 - 2 * k); scrollTo({ top: (x! + (y! - x!) * v) * room, behavior: 'instant' }); if (k < 1) requestAnimationFrame(f); else r(); }; requestAnimationFrame(f); }), [a, b, ms]);
    await film('hero', s, { fps: 15, q: 42, still: 0.2 }, async () => { const runs = await live(p); await p.waitForTimeout(3300); let at = 0; for (const x of [0.215, 0.345, 0.475, 0.605, 0.735]) { await go(at, x, at ? 420 : 900); at = x; await p.waitForTimeout(1250); } await go(at, 0, 1100); await p.waitForTimeout(1200); return { still: runs + 2.6, from: runs - 1.6 }; });
  } },
  // rm -rf /*, then back.
  undo: { wide: [1200, 860], phone: [390, 640], shoot: async (s) => {
    const p = s.page; await p.addStyleTag({ content: `#undo { min-height: 100vh !important; padding-block: ${s.phone ? 20 : 36}px !important; } #undo .lead { display: none !important; } #undo .slot { max-width: none !important; max-height: none !important; }` }); const start = async () => { await to(p, '#undo'); await p.evaluate(() => { scrollBy({ top: -3, behavior: 'instant' }); }); }; await start(); await p.waitForTimeout(1500); await start(); await p.waitForTimeout(300);  // just before the scene comes to a stand. From there on it plays by itself, and here only the button does
    await film('undo', s, { fps: 15, q: 78, still: 0.66, crop: { x: 0, y: 4, width: s.box.width - RAIL, height: s.box.height - 4 } }, async () => { await p.waitForTimeout(1200); await p.locator('#wreck').click(); await p.waitForFunction(() => document.querySelector('#result')!.textContent!.includes('It is gone'), null, { timeout: 40_000 }); const gone = Date.now() / 1000; await p.waitForTimeout(2600); await p.locator('#back').click(); await p.waitForTimeout(3600); return { still: gone + 2.3 }; });
    console.log('undo says:', (await p.locator('#result').innerText()).replace(/\s+/g, ' '));
  } },
  // A recorded session of an agent, one step after the other. The steps have their places on the page, and a press on one goes there.
  agent: { wide: [1200, 760], phone: [390, 760], shoot: async (s) => {
    const p = s.page, press = (q: string, i = 0) => p.evaluate(([x, k]) => { document.querySelectorAll<HTMLButtonElement>(x as string)[k as number]!.click(); }, [q, i] as const), n = await p.locator('.job[data-job=gui] .calls button').count(), show = (i: number) => (i ? press('.job[data-job=gui] .calls button', i - 1) : press('[data-tab=gui]'));
    await p.addStyleTag({ content: `#session .pin { padding-top: ${s.phone ? 18 : 30}px !important; } #session .job { margin-top: 0 !important; height: auto !important; min-height: calc(100svh - 70px); }` }); await to(p, '#session'); for (let i = 0; i <= n; i++) { await show(i); await p.waitForTimeout(500); } await show(0); await p.waitForTimeout(1500);
    await film('agent', s, { fps: 10, q: 80, still: 0.55, crop: { x: 0, y: 0, width: s.box.width - RAIL, height: s.box.height } }, async () => { await p.waitForTimeout(1600); for (let i = 1; i <= n; i++) { await show(i); await p.waitForTimeout(1500); } await p.evaluate(() => scrollBy({ top: innerHeight * 0.3, behavior: 'instant' })); await p.waitForTimeout(3200); });
  } },
  // One machine becomes two.
  copies: { wide: [1200, 900], phone: [390, 1240], still: true, shoot: async (s) => {
    const p = s.page; await to(p, '#copies'); await p.waitForTimeout(600); await p.evaluate(() => { const e = document.querySelector('.split')!.getBoundingClientRect(); scrollTo({ top: e.top + scrollY - 20, behavior: 'instant' }); }); await p.waitForTimeout(400);
    const c = await area(p, '.split'), id = `copies${s.phone ? '-phone' : ''}`, png = `${root}build/${id}.png`;
    await p.screenshot({ path: png, clip: { x: c.x - 12, y: c.y - 12, width: c.width + 24, height: c.height + 24 } }); await run('cwebp', FLAT(png, id)); console.log(id, kb(`${out}${id}.webp`));
  } },
  // Each bar takes as long as the start that it shows.
  speed: { wide: [1000, 640], phone: [390, 700], shoot: async (s) => {
    const p = s.page; await to(p, '#speed'); await p.waitForTimeout(2500); await p.evaluate(() => { document.querySelector<HTMLElement>('#yours')!.hidden = true; const c = document.querySelector<HTMLElement>('#chart')!; c.classList.remove('run'); c.style.removeProperty('--k'); c.querySelectorAll('.ruler span').forEach((x, i, l) => { x.textContent = `${i * 100}${i === l.length - 1 ? ' ms' : ''}`; }); c.scrollIntoView({ block: 'center', behavior: 'instant' }); }); await p.waitForTimeout(400);  // the ruler fits the four measured starts, and not the start of this computer
    const off = await p.evaluate(() => { const k = document.querySelector<HTMLElement>('#chart'); return [...document.querySelectorAll<HTMLElement>('.lane:not([hidden])')].map((l) => { const t = l.querySelector('.track')!.getBoundingClientRect(), b = l.querySelector('.to-desktop')!.getBoundingClientRect(), last = [...k!.querySelectorAll('.ruler span')].at(-1)!.textContent!; return Math.abs((b.width / t.width) * parseFloat(last) - parseFloat(/(\d+) ms/.exec(l.innerText)![1]!)); }); }); if (off.length !== 4 || off.some((x) => x > 2)) console.log('speed: bars differ from the ruler by', off.map((x) => x.toFixed(1)).join(', '), 'ms');
    const crop = await area(p, '#chart'); await film('speed', s, { fps: 30, q: 86, still: 0.9, crop }, async () => { await p.evaluate(() => { document.querySelector<HTMLButtonElement>('#again')!.click(); }); await p.waitForTimeout(5200); });
  } },
  // One square for each kilobyte.
  size: { wide: [1200, 700], phone: [390, 590], still: true, shoot: async (s) => {
    const p = s.page; await to(p, '#size', 1); await p.waitForTimeout(1200); await p.evaluate((x) => { document.querySelector<HTMLElement>('#size .pin')!.style.paddingTop = `${x}px`; dispatchEvent(new Event('resize')); }, s.phone ? 24 : 44); await p.waitForTimeout(600);
    const id = `size${s.phone ? '-phone' : ''}`, png = `${root}build/${id}.png`; await p.screenshot({ path: png, clip: { x: 0, y: 0, width: s.box.width - RAIL, height: s.box.height } }); await run('cwebp', FLAT(png, id)); console.log(id, kb(`${out}${id}.webp`));
  } },
};
try { for (const [name, { wide, phone, still, shoot }] of Object.entries(scenes)) if (!only.length || only.includes(name)) for (const [w, h] of [wide, phone]) { const s = await open(w, h, name === 'hero', name === 'hero', still); try { await shoot(s); } finally { await s.close(); } } } finally { server.kill(); }  // one at a time: two browsers would share the processor, and each film would have fewer frames
