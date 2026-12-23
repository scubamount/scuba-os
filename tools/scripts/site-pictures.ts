/** Makes the icons, the share card, the picture of the computer in parts and the diver of the page for wrong addresses, with a browser, from the built site. Run build-site.ts before and after. */
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { smooth } from './smooth.ts';
const root = fileURLToPath(new URL('../../', import.meta.url)), out = `${root}site/assets/`, tmp = `${root}build/picture.png`;
const server = spawn(`${root}native/target/release/scuba`, ['serve', '--dist', `${root}dist-site`, '--listen', '127.0.0.1:0'], { stdio: ['ignore', 'pipe', 'inherit'] }), base = await new Promise<string>((r) => server.stdout.once('data', (d) => r(String(d).split('\n')[0]!)));
const b = await chromium.launch(), turned = await chromium.launch({ args: smooth }), icon = readFileSync(`${out}icon.svg`, 'utf8'), tile = readFileSync(`${root}site/brand/tile.svg`, 'utf8');
for (const n of [32, 180, 192, 512]) { const p = await b.newPage({ viewport: { width: n, height: n } }); await p.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:auto}</style>${n > 32 ? tile : icon}`); await p.screenshot({ path: `${out}icon-${n}.png`, omitBackground: true }); await p.close(); }
{ // the share card is the first screen of the page, set for a card. Its computer does not run, so the screen is the print
  const p = await (await turned.newContext({ viewport: { width: 1200, height: 630 }, bypassCSP: true })).newPage(); await p.route('**/images/**', (r) => r.abort()); await p.goto(base); await p.addStyleTag({ path: `${root}site/share.css` }); await p.waitForSelector('html.go', { state: 'attached' });
  await p.evaluate(() => { document.querySelectorAll('.proof dt')[1]!.textContent = 'to a desktop'; dispatchEvent(new Event('resize')); }); await p.waitForSelector('.hang'); await p.waitForTimeout(2500); await p.screenshot({ path: `${out}share.png` }); }
{ const p = await (await turned.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage(); await p.goto(base); await p.waitForSelector('.machine[data-live]', { state: 'attached' });
  await p.evaluate(() => { const e = document.querySelector<HTMLElement>('#top')!; scrollTo({ top: 0.205 * (e.offsetHeight - innerHeight), behavior: 'instant' }); for (const q of ['.bar', '.gauge', '#parts', '#intro']) document.querySelector<HTMLElement>(q)!.style.display = 'none'; }); await p.waitForTimeout(1500); await p.screenshot({ path: tmp }); execFileSync('cwebp', ['-quiet', '-q', '86', tmp, '-o', `${out}apart.webp`]); }
{ // the diver, one pixel for each cell, for a browser without scripts or WebGL
  const p = await (await turned.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })).newPage(); await p.goto(`${base}404.html`); await p.waitForSelector('.diver.live canvas'); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(400); const png = await p.evaluate(() => document.querySelector<HTMLCanvasElement>('.diver canvas')!.toDataURL('image/png')); writeFileSync(`${out}lost.png`, Buffer.from(png.split(',')[1]!, 'base64')); }
await b.close(); await turned.close(); server.kill();
