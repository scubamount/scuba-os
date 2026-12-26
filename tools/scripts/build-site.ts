/**
 * Builds the website into dist-site/: the story page, the full-window computer and the guest images.
 * Every number on the page comes from dist/, from docs/BENCHMARKS.md or from site/assets/. Run build-web.ts first.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';
import { story } from './agent-story.ts';
import { climbStyles, experiments, raceStyles } from './experiment-story.ts';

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
const LANES = ([['On your computer, without a browser', 'scuba'], ['In Chromium', 'chromium'], ['In WebKit', 'webkit'], ['In Firefox', 'firefox']] as const).toSorted((a, b) => desktop[a[1]] - desktop[b[1]]);
/** The projects at the end of the page, in the order of their divers. The names and the glyphs come from the design source. */
const CREW = { 'scuba-os': 'https://scubaos.pages.dev/', scubadive: 'https://scubamount.github.io/scubadive/', 'agent-inflight': 'https://scubamount.github.io/agent-inflight/', 'scuba-replay': 'https://github.com/scubamount/scuba-replay', 'scuba-filter': 'https://github.com/scubamount/scuba-filter', 'model-mesh': 'https://github.com/scubamount/model-mesh' }, marks = json<{ projects: Array<{ id: string; name: string; geometry: string; print?: string }> }>(`${site}brand/manifest.json`).projects;
const crew = Object.entries(CREW).map(([id, href]) => { const m = marks.find((x) => x.id === id); if (!m) throw new Error(`site/brand/manifest.json has no ${id}`); return `    <a href="${href}" data-d="${m.print ?? m.geometry}"${id === 'scuba-os' ? ' aria-current="page"' : ''}>${m.name}</a>`; }).join('\n');
const url = process.env.SITE_URL ?? ''; if (url && !/^https:\/\/[^/]+\/(.*\/)?$/.test(url)) throw new Error('SITE_URL must be like https://example.com/'); if (!url) console.log('SITE_URL is not set: link previews of the published site will have no picture');
const values: Record<string, string> = {
  url,
  share: put('assets', 'share', 'png', readFileSync(`${site}assets/share.png`)),  // whoever shows a link preview keeps the picture by its address, so a new picture has a new one
  core: kb(core), page: kb(page), zstd: kb(zstd), linux: kb(linux), disk: kb(disk), allKb: n0(all / 1000), all: (all / 1e6).toFixed(1), squares: squares.join(' '),
  pieces: String(pieces.total), piecesRead: String(pieces.read.length), memoryUsed: `${Math.round(pages.used / 256)} MB`,
  start: ms(desktop.chromium), open: ms(row('Page open').chromium), restore: ms(row('Restore').chromium), restoreNative: ms(row('Restore').scuba), snapshot: ms(row('Snapshot').chromium), snapshotNative: ms(row('Snapshot').scuba), shellNative: ms(shell.scuba), shellChromium: ms(shell.chromium), desktopNative: ms(desktop.scuba), key: ms(row('Key to').chromium), run: ms(row('`scuba run').scuba), mips: n0(row('Shell loop').chromium), memory: n0(row('Memory').scuba), slowest: ms(Math.max(...LANES.map(([, h]) => desktop[h]))),
  log: esc(text(`${site}assets/log.txt`).split('\n').filter((l) => l.length > 24).slice(0, 23).map((l) => l.slice(0, 92)).join('\n')),
  cells: Array.from({ length: pieces.total }, (_, i) => `<rect x="${(i % 15) * 10}" y="${Math.floor(i / 15) * 11}" width="9" height="10"${pieces.read.includes(i) ? ' class="read"' : ''}/>`).join(''),
  lanes: LANES.map(([name, h]) => `<li class="lane" data-host="${h}"><span class="who">${name}</span><span class="track"><i class="to-desktop"></i><i class="to-shell"></i></span><span class="when"><b><mark>${ms(desktop[h])} ms</mark></b> <span>command line at ${ms(shell[h])}</span></span></li>`).join('\n'),
  badge: `<svg viewBox="3 15 58 35" aria-hidden="true">${/<\/desc>(.*)<\/svg>/s.exec(text(`${site}brand/badge-dark.svg`))![1]!}</svg>`,  // cut to the edges of the mask
  crew, ...story(), ...experiments(), trialCount: String(uses.trialCount), trials: (uses.trials / 1000).toFixed(1), ten: (uses.ten / 1000).toFixed(2), riscv: (uses.riscv / 1000).toFixed(2), hour: String(uses.hour),
};
const lanes = `\n/* Made by build-site.ts from docs/BENCHMARKS.md. */\n${LANES.map(([, h]) => `.lane[data-host=${h}]{--shell:${shell[h] / SCALE};--shell-ms:${shell[h]}ms;--desktop:${desktop[h] / SCALE};--desktop-ms:${desktop[h]}ms}`).join('\n')}\n${climbStyles()}${raceStyles()}`;

// ---- files
const fonts = Object.fromEntries([['host', 'host-grotesk/files/host-grotesk-latin-wght-normal'], ['martian', 'martian-mono/files/martian-mono-latin-wght-normal']].map(([k, f]) => [k!, put('assets', k!, 'woff2', readFileSync(`${root}node_modules/@fontsource-variable/${f}.woff2`))]));
writeFileSync(`${out}assets/fonts-license.txt`, ['host-grotesk', 'martian-mono'].map((f) => text(`${root}node_modules/@fontsource-variable/${f}/LICENSE`)).concat(text(`${site}brand/THIRD-PARTY.txt`)).join('\n\n'));  // and those of the code that draws the divers
const app = readdirSync(`${out}app`), named = (p: string) => `"./${app.find((f) => f.startsWith(p))!}"`;
/** drip.js 1.1.0 packs the row where a line starts into bytes. While a picture falls apart that row has a fraction, and the fraction would spoil the end of the line. So the build rounds it. */
const rows: Plugin = { name: 'whole-rows', setup: (b) => { b.onLoad({ filter: /\/brand\/drip\.js$/ }, ({ path }) => { const from = 'L=clamp(L,0.,4095.);', to = 'L=floor(clamp(L,0.,4095.));', t = text(path); if (!t.includes(from) && !t.includes(to)) throw new Error('site/brand/drip.js packs the start of a line in another way: check the plugin whole-rows'); return { contents: t.replace(from, to) }; }); } };
const bundle = async (entry: string) => Buffer.from((await build({ entryPoints: [site + entry], bundle: true, format: 'esm', target: ['chrome114', 'firefox125', 'safari17'], minify: true, write: false, legalComments: 'none', plugins: [rows], define: { VM_WORKER: named('vm-'), RENDER_WORKER: named('render-'), SCALE: String(SCALE), GLYPH: JSON.stringify(marks.find((m) => m.id === 'scuba-os')!.print) } })).outputFiles[0]!.contents);
/** The roles, and the fonts under their hashed names. The styles of the page come after them. */
const tokens = Object.entries({ 'host-grotesk': fonts.host!, 'martian-mono': fonts.martian! }).reduce((t, [name, f]) => { const from = `url("fonts/${name}.woff2")`; if (!t.includes(from)) throw new Error(`site/brand/tokens.css has no ${from}`); return t.replace(from, `url("${f.replace('assets/', '')}")`); }, text(`${site}brand/tokens.css`));
/** The name in signal flags on a Flame ground: white and yellow print white, red prints ink, blue prints carbon, and black is the ground. */
const { flags } = json<{ flags: Record<string, Array<[string, string]>> }>(`${site}brand/flags.json`), TONES: Record<string, string> = { w: '#fff', g: '#fff', f: '#080B0D', s: '#3A4147' };
const flag = (c: string): string => { if (!flags[c]) throw new Error(`site/brand/flags.json has no ${c}`); return flags[c].filter(([t]) => TONES[t]).map(([t, d]) => `<path fill="${TONES[t]}" d="${d}"/>`).join(''); };
/** For the side of the computer. That side looks away from the reader, so a flag is wide in this picture and square on the page. */
const plate = (name: string, wide = 64, high = 6.1): string => {
  const letters = [...name.toUpperCase()], n = letters.filter((c) => c !== ' ').length, gap = (100 - n * high) / (n + 1 + 0.7 * (letters.length - n)); let y = gap;
  const g = letters.map((c) => { if (c === ' ') { y += 0.7 * gap; return ''; } const at = y; y += high + gap; return `<g transform="translate(${(100 - wide) / 2} ${at.toFixed(2)}) scale(${wide / 8} ${high / 8})">${flag(c)}</g>`; }).join('');
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">${g}</svg>`)}`;
};
/** For a band at the edge of a page. */
const hoist = (name: string): string => `<p class="hoist" aria-hidden="true">${[...name.toUpperCase()].filter((c) => c !== ' ').map((c) => `<svg viewBox="0 0 8 8">${flag(c)}</svg>`).join('')}</p>`;
const small = async (contents: string) => (await build({ stdin: { contents, loader: 'css' }, minify: true, write: false })).outputFiles[0]!.text;
/** The last screen. This page has it on Flame only, so the picture for a dark ground stays out. */
const end = (text(`${site}brand/scene.css`) + text(`${site}brand/crew.css`)).replace(/\.sc-crew\.dark::before,\.sc-crew\.dark::after\{[^}]*\}\n/, ''); if (end.includes('crew-dark')) throw new Error('site/brand/crew.css asks for crew-dark.png');
const css = await small(tokens + end + text(`${site}style.css`).replace('HOIST', () => plate('Scuba OS')) + lanes), sans = put('assets', 'computer', 'css', await small(/@font-face\{font-family:"Host Grotesk".*?\}/s.exec(tokens)![0]));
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
<main><div class="diver" aria-hidden="true"></div>${hoist('Scuba OS')}<div class="say"><h1><span>No page at</span> <span>this address.</span></h1><a class="act" href="${base}">Go to the computer</a></div></main>
<script type="module" src="${base}${put('app', 'lost', 'js', await bundle('lost.ts'))}"></script>
</body>
</html>
`));
// The computer page has the font only here. In dist/ it uses the font of the system, so the program and the measured size stay small. A link to it has the preview of the front page.
const preview = /<meta property="og:type".*<meta name="twitter:card"[^>]*>\n/s.exec(text(`${out}index.html`))?.[0]; if (!preview) throw new Error('site/index.html has no tags for the link preview');
writeFileSync(`${out}computer/index.html`, text(`${dist}index.html`).replaceAll('="app/', '="../app/').replace('</head>', () => `${preview}<link rel="preload" href="../${fonts.host}" as="font" type="font/woff2" crossorigin>\n<link rel="stylesheet" href="../${sans}">\n</head>`));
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
for (const [k, v] of Object.entries(values)) if (!['log', 'cells', 'lanes', 'tabs', 'jobs', 'tools', 'toolText', 'crew', 'stairs', 'rounds', 'climbScript', 'scoreRows', 'scoreMinutes'].includes(k)) console.log(k.padEnd(14), v);
