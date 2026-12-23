/**
 * Builds the website into dist-site/: the story page, the full-window computer and the guest images.
 * Every number on the page comes from dist/, from docs/BENCHMARKS.md or from site/assets/. Run build-web.ts first.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { story } from './agent-story.ts';

const root = fileURLToPath(new URL('../../', import.meta.url)), site = `${root}site/`, dist = `${root}dist/`, out = `${root}dist-site/`;
const text = (f: string) => readFileSync(f, 'utf8'), json = <T>(f: string) => JSON.parse(text(f)) as T;
const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
rmSync(out, { recursive: true, force: true }); mkdirSync(`${out}computer`, { recursive: true });
cpSync(`${dist}app`, `${out}app`, { recursive: true }); cpSync(`${dist}images`, `${out}images`, { recursive: true }); cpSync(`${site}assets`, `${out}assets`, { recursive: true });
const put = (dir: string, name: string, ext: string, b: Uint8Array | string) => { const f = `${dir}/${name}-${createHash('sha256').update(b).digest('hex').slice(0, 12)}.${ext}`; writeFileSync(out + f, b); return f; };

// ---- numbers
type Row = Record<'scuba' | 'node' | 'chromium' | 'firefox' | 'webkit', number>;
const HOSTS = ['scuba', 'node', 'chromium', 'firefox', 'webkit'] as const;
export const bench = Object.fromEntries(text(`${root}docs/BENCHMARKS.md`).split('\n').filter((l) => l.startsWith('| ') && l.includes('**')).map((l) => { const [name, ...cells] = l.split('|').slice(1, -1).map((c) => c.trim()); return [name!, Object.fromEntries(HOSTS.map((h, i) => [h, Number(/\*\*([\d.]+)\*\*/.exec(cells[i]!)?.[1] ?? NaN)])) as Row]; }));
const row = (start: string): Row => { const k = Object.keys(bench).find((x) => x.startsWith(start)); if (!k) throw new Error(`docs/BENCHMARKS.md has no row "${start}"`); return bench[k]!; };
const bytes = JSON.parse(execFileSync(process.execPath, [`${root}tools/scripts/check-size.ts`, '--json'], { encoding: 'utf8' })) as Record<string, number>, size = (start: string) => bytes[Object.keys(bytes).find((x) => x.startsWith(start))!]!;
const core = size('Core'), page = size('Page'), zstd = size('Zstandard'), linux = size('Kernel'), all = size('Whole'), disk = all - core - page - zstd - linux;
const pieces = json<{ total: number; bytes: number; read: number[] }>(`${site}assets/disk.json`), pages = json<{ used: number; total: number }>(`${site}assets/memory.json`);
const uses = json<{ ten: number; riscv: number; trials: number; trialCount: number; hour: number }>(`${site}uses.json`);
const n0 = (v: number) => Math.round(v).toLocaleString('en-US'), kb = (v: number) => (v < 1e5 ? (v / 1000).toFixed(1) : n0(v / 1000)), ms = (v: number) => (v < 10 ? v.toFixed(1) : n0(v));
/** Whole kilobytes that add up to the whole: the largest remainders round up. */
const parts = [core, page, zstd, linux, disk], squares = parts.map((b) => Math.floor(b / 1000)); { let left = Math.round(all / 1000) - squares.reduce((a, b) => a + b, 0); for (const [i] of parts.map((b, i) => [i, b % 1000] as const).sort((a, b) => b[1] - a[1])) if (left-- > 0) squares[i]!++; }
const shell = row('Boot to a shell'), desktop = row('Boot to the desktop'), SCALE = 500;
const LANES = ([['The scuba program', 'scuba'], ['Chromium', 'chromium'], ['WebKit', 'webkit'], ['Firefox', 'firefox']] as const).toSorted((a, b) => desktop[a[1]] - desktop[b[1]]);
const url = process.env.SITE_URL ?? ''; if (url && !/^https:\/\/[^/]+\/(.*\/)?$/.test(url)) throw new Error('SITE_URL must be like https://example.com/'); if (!url) console.log('SITE_URL is not set: link previews of the published site will have no picture');
const values: Record<string, string> = {
  url,
  core: kb(core), page: kb(page), zstd: kb(zstd), linux: kb(linux), disk: kb(disk), allKb: n0(all / 1000), all: (all / 1e6).toFixed(1), squares: squares.join(' '),
  diskMb: (pieces.total * pieces.bytes / 1e6).toFixed(1), pieces: String(pieces.total), piecesRead: String(pieces.read.length), pagesUsed: n0(pages.used), pagesAll: n0(pages.total),
  start: ms(desktop.chromium), open: ms(row('Page open').chromium), restore: ms(row('Restore').chromium), restoreNative: ms(row('Restore').scuba), snapshot: ms(row('Snapshot').chromium), snapshotNative: ms(row('Snapshot').scuba), shellNative: ms(shell.scuba), shellChromium: ms(shell.chromium), desktopNative: ms(desktop.scuba), key: ms(row('Key to').chromium), run: ms(row('`scuba run').scuba), mips: n0(row('Shell loop').chromium), memory: n0(row('Memory').scuba), slowest: ms(Math.max(...LANES.map(([, h]) => desktop[h]))),
  log: esc(text(`${site}assets/log.txt`).split('\n').filter((l) => l.length > 24).slice(0, 23).map((l) => l.slice(0, 92)).join('\n')),
  cells: Array.from({ length: pieces.total }, (_, i) => `<rect x="${(i % 15) * 10}" y="${Math.floor(i / 15) * 11}" width="9" height="10"${pieces.read.includes(i) ? ' class="read"' : ''}/>`).join(''),
  lanes: LANES.map(([name, h]) => `<li class="lane" data-host="${h}"><span class="who">${name}</span><span class="track"><i class="to-desktop"></i><i class="to-shell"></i></span><span class="when"><b>${ms(desktop[h])} ms</b> <span>shell at ${ms(shell[h])}</span></span></li>`).join('\n'),
  badge: `<svg viewBox="3 15 58 35" aria-hidden="true">${/<\/desc>(.*)<\/svg>/s.exec(text(`${site}brand/badge-dark.svg`))![1]!}</svg>`,  // cut to the edges of the mask
  ...story(), trialCount: String(uses.trialCount), trials: (uses.trials / 1000).toFixed(1), ten: (uses.ten / 1000).toFixed(2), riscv: (uses.riscv / 1000).toFixed(2), hour: String(uses.hour),
};
const lanes = `\n/* Made by build-site.ts from docs/BENCHMARKS.md. */\n${LANES.map(([, h]) => `.lane[data-host=${h}]{--shell:${shell[h] / SCALE};--shell-ms:${shell[h]}ms;--desktop:${desktop[h] / SCALE};--desktop-ms:${desktop[h]}ms}`).join('\n')}\n`;

// ---- files
const fonts = Object.fromEntries([['host', 'host-grotesk/files/host-grotesk-latin-wght-normal'], ['martian', 'martian-mono/files/martian-mono-latin-wght-normal']].map(([k, f]) => [k!, put('assets', k!, 'woff2', readFileSync(`${root}node_modules/@fontsource-variable/${f}.woff2`))]));
writeFileSync(`${out}assets/fonts-license.txt`, ['host-grotesk', 'martian-mono'].map((f) => text(`${root}node_modules/@fontsource-variable/${f}/LICENSE`)).join('\n\n'));
const app = readdirSync(`${out}app`), named = (p: string) => `"./${app.find((f) => f.startsWith(p))!}"`;
const bundle = async (entry: string) => Buffer.from((await build({ entryPoints: [site + entry], bundle: true, format: 'esm', target: ['chrome114', 'firefox125', 'safari17'], minify: true, write: false, legalComments: 'none', define: { VM_WORKER: named('vm-'), RENDER_WORKER: named('render-'), SCALE: String(SCALE) } })).outputFiles[0]!.contents);
/** The roles, and the fonts under their hashed names. The styles of the page come after them. */
const tokens = Object.entries({ 'host-grotesk': fonts.host!, 'martian-mono': fonts.martian! }).reduce((t, [name, f]) => { const from = `url("fonts/${name}.woff2")`; if (!t.includes(from)) throw new Error(`site/brand/tokens.css has no ${from}`); return t.replace(from, `url("${f.replace('assets/', '')}")`); }, text(`${site}brand/tokens.css`));
const small = async (contents: string) => (await build({ stdin: { contents, loader: 'css' }, minify: true, write: false })).outputFiles[0]!.text;
const css = await small(tokens + text(`${site}style.css`) + lanes), sans = put('assets', 'computer', 'css', await small(/@font-face\{font-family:"Host Grotesk".*?\}/s.exec(tokens)![0]));
Object.assign(values, { fontHost: fonts.host!, fontMartian: fonts.martian!, css: put('assets', 'site', 'css', css), first: put('app', 'first', 'js', await bundle('first.ts')), main: put('app', 'site', 'js', await bundle('main.ts')) });
/** Capitals of this weight and spacing touch, or nearly touch, in a few pairs, such as E and A. The first letter of each pair gets more room. */
const open = (html: string) => html.replace(/<(h[12])\b.*?<\/\1>/gs, (h) => h.replace(/>[^<]+/g, (t) => t.replace(/e(?=[avx.])|k(?=[t.])|t(?=w)|y(?=t)|s(?=[st,])|[go](?=o)|o(?=[cs])|u(?=[tx])|r(?=,)/gi, '<span class="sc-open">$&</span>')));
for (const f of ['index.html', 'llms.txt']) writeFileSync(out + f, open(text(site + f).replace(/\{\{(\w+)\}\}/g, (_, k: string) => { const v = values[k]; if (v === undefined || (/NaN|undefined/.test(v) && k !== 'jobs')) throw new Error(`site/${f} asks for {{${k}}}: ${v}`); return v; })));
// Without this file, Cloudflare Pages answers each wrong address with the front page. The address can have any depth, so the links start at the root of the site.
const base = url ? new URL(url).pathname : '/';
writeFileSync(`${out}404.html`, open(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found: scuba-os</title>
<meta name="robots" content="noindex">
<meta name="theme-color" content="#080B0D">
<link rel="icon" href="${base}assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${base}${values.css}">
</head>
<body class="lost">
<header class="bar"><a class="name" href="${base}" aria-label="scuba os, to the front page">${values.badge}<span>scuba os</span></a></header>
<main><h1><span>This page does not exist.</span> <span>The computer is still here.</span></h1><a class="act" href="${base}">Go to the computer</a></main>
</body>
</html>
`));
// The computer page has the font only here. In dist/ it uses the font of the system, so the program and the measured size stay small.
writeFileSync(`${out}computer/index.html`, text(`${dist}index.html`).replaceAll('="app/', '="../app/').replace('</head>', `<link rel="preload" href="../${fonts.host}" as="font" type="font/woff2" crossorigin>\n<link rel="stylesheet" href="../${sans}">\n</head>`));
const headers = text(`${root}web/public/_headers`).replace("img-src 'self' data:;", "img-src 'self' data:; font-src 'self'; manifest-src 'self';"); if (!headers.includes('font-src')) throw new Error('web/public/_headers changed: no img-src to extend');
writeFileSync(`${out}licenses.txt`, text(`${root}guest/NOTICES.txt`));  // whoever serves the guest also gives its licenses
// The names of the styles and fonts hold a hash of their content. The pictures keep their names, so a browser asks again after a day.
writeFileSync(`${out}_headers`, `${headers.trimEnd()}
/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=86400
/assets/*.css
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
/assets/*.woff2
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`);
for (const [k, v] of Object.entries(values)) if (!['log', 'cells', 'lanes', 'tabs', 'jobs', 'tools', 'toolText'].includes(k)) console.log(k.padEnd(14), v);
