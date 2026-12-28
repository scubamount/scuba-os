/** Captures the icons and the computer in parts. Run build-site.ts before and after. */
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { smooth } from './smooth.ts';
const root = fileURLToPath(new URL('../../', import.meta.url)), out = `${root}site/assets/`, tmp = `${root}build/picture.png`;
const server = spawn(`${root}native/target/release/scuba`, ['serve', '--dist', `${root}dist-site`, '--listen', '127.0.0.1:0'], { stdio: ['ignore', 'pipe', 'inherit'] }), base = await new Promise<string>((r) => server.stdout.once('data', (d) => r(String(d).split('\n')[0]!)));
const b = await chromium.launch(), turned = await chromium.launch({ args: smooth }), icon = readFileSync(`${out}icon.svg`, 'utf8'), tile = readFileSync(`${root}site/brand/tile.svg`, 'utf8');
for (const n of [32, 180, 192, 512]) { const p = await b.newPage({ viewport: { width: n, height: n } }); await p.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:auto}</style>${n > 32 ? tile : icon}`); await p.screenshot({ path: `${out}icon-${n}.png`, omitBackground: true }); await p.close(); }
{
  const p = await (await turned.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })).newPage(); await p.goto(base); await p.waitForSelector('.machine[data-live]', { state: 'attached' });
  await p.evaluate(() => { const e = document.querySelector<HTMLElement>('#top')!; scrollTo({ top: 0.205 * (e.offsetHeight - innerHeight), behavior: 'instant' }); for (const q of ['.bar', '.gauge', '#parts', '#intro']) document.querySelector<HTMLElement>(q)!.style.display = 'none'; }); await p.waitForTimeout(1500); await p.screenshot({ path: tmp }); execFileSync('cwebp', ['-quiet', '-q', '86', tmp, '-o', `${out}apart.webp`]);
}
await b.close(); await turned.close(); server.kill();
