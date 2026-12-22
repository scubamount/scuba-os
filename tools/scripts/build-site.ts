/**
 * Builds the website into dist-site/: the story page, the full-window computer and the guest images.
 * Every number on the page comes from dist/, from docs/BENCHMARKS.md or from site/assets/. Run build-web.ts first.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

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
const pieces = json<{ total: number; bytes: number; read: number[] }>(`${site}assets/disk.json`), pages = json<{ used: number; total: number }>(`${site}assets/memory.json`), calls = json<Array<{ tool: string; args: Record<string, unknown>; ms: number; answer: string; picture: string }>>(`${site}assets/agent.json`);
const n0 = (v: number) => Math.round(v).toLocaleString('en-US'), kb = (v: number) => (v < 1e5 ? (v / 1000).toFixed(1) : n0(v / 1000)), ms = (v: number) => (v < 10 ? v.toFixed(1) : n0(v));
/** Whole kilobytes that add up to the whole: the largest remainders round up. */
const parts = [core, page, zstd, linux, disk], squares = parts.map((b) => Math.floor(b / 1000)); { let left = Math.round(all / 1000) - squares.reduce((a, b) => a + b, 0); for (const [i] of parts.map((b, i) => [i, b % 1000] as const).sort((a, b) => b[1] - a[1])) if (left-- > 0) squares[i]!++; }
const shell = row('Boot to a shell'), desktop = row('Boot to the desktop'), SCALE = 500;
const LANES = ([['The scuba program', 'scuba'], ['Chromium', 'chromium'], ['WebKit', 'webkit'], ['Firefox', 'firefox']] as const).toSorted((a, b) => desktop[a[1]] - desktop[b[1]]);
const say = (c: (typeof calls)[number]) => { const a = c.args as Record<string, string> & { actions?: Array<Record<string, string>> }; return c.tool === 'act' ? a.actions!.map((x) => (x.type === 'type' ? `type "${x.text!.trim()}"` : x.type === 'click' ? `click ${x.x}, ${x.y}` : '')).filter(Boolean).join(', ') : c.tool === 'exec' ? a.command! : c.tool === 'write_file' ? a.path! : c.tool === 'vm_create' ? `${a.mode}, ${a.width} x ${a.height}` : c.tool === 'restore' ? a.snapshot! : ''; };
const url = process.env.SITE_URL ?? ''; if (url && !/^https:\/\/[^/]+\/(.*\/)?$/.test(url)) throw new Error('SITE_URL must be like https://example.com/'); if (!url) console.log('SITE_URL is not set: link previews of the published site will have no picture');
const values: Record<string, string> = {
  url,
  core: kb(core), page: kb(page), zstd: kb(zstd), linux: kb(linux), disk: kb(disk), allKb: n0(all / 1000), all: (all / 1e6).toFixed(1), squares: squares.join(' '),
  diskMb: (pieces.total * pieces.bytes / 1e6).toFixed(1), pieces: String(pieces.total), piecesRead: String(pieces.read.length), pagesUsed: n0(pages.used), pagesAll: n0(pages.total),
  start: ms(desktop.chromium), open: ms(row('Page open').chromium), restore: ms(row('Restore').chromium), restoreNative: ms(row('Restore').scuba), snapshot: ms(row('Snapshot').chromium), key: ms(row('Key to').chromium), run: ms(row('`scuba run').scuba), mips: n0(row('Shell loop').chromium), memory: n0(row('Memory').scuba), slowest: ms(Math.max(...LANES.map(([, h]) => desktop[h]))),
  log: esc(text(`${site}assets/log.txt`).split('\n').filter((l) => l.length > 24).slice(0, 23).map((l) => l.slice(0, 92)).join('\n')),
  cells: Array.from({ length: pieces.total }, (_, i) => `<rect x="${(i % 15) * 10}" y="${Math.floor(i / 15) * 11}" width="9" height="10"${pieces.read.includes(i) ? ' class="read"' : ''}/>`).join(''),
  lanes: LANES.map(([name, h]) => `<li class="lane" data-host="${h}"><span class="who">${name}</span><span class="track"><i class="to-desktop"></i><i class="to-shell"></i></span><span class="when"><b>${ms(desktop[h])} ms</b> <span>shell at ${ms(shell[h])}</span></span></li>`).join('\n'),
  calls: calls.map((c, i) => `<li><button type="button" data-step="${i}"${i ? '' : ' aria-current="step"'}><b>${c.tool}</b><span class="args">${esc(say(c))}</span><span class="took">${ms(c.ms)} ms</span><span class="answer">${esc(c.answer)}</span></button></li>`).join('\n'),
};
const lanes = `\n/* Made by build-site.ts from docs/BENCHMARKS.md. */\n${LANES.map(([, h]) => `.lane[data-host=${h}]{--shell:${shell[h] / SCALE};--shell-ms:${shell[h]}ms;--desktop:${desktop[h] / SCALE};--desktop-ms:${desktop[h]}ms}`).join('\n')}\n`;

// ---- files
const fonts = Object.fromEntries([['host', 'host-grotesk/files/host-grotesk-latin-wght-normal'], ['martian', 'martian-mono/files/martian-mono-latin-wght-normal']].map(([k, f]) => [k!, put('assets', k!, 'woff2', readFileSync(`${root}node_modules/@fontsource-variable/${f}.woff2`))]));
writeFileSync(`${out}assets/fonts-license.txt`, ['host-grotesk', 'martian-mono'].map((f) => text(`${root}node_modules/@fontsource-variable/${f}/LICENSE`)).join('\n\n'));
const app = readdirSync(`${out}app`), named = (p: string) => `"./${app.find((f) => f.startsWith(p))!}"`;
const bundle = async (entry: string) => Buffer.from((await build({ entryPoints: [site + entry], bundle: true, format: 'esm', target: ['chrome114', 'firefox125', 'safari17'], minify: true, write: false, legalComments: 'none', define: { VM_WORKER: named('vm-'), RENDER_WORKER: named('render-'), SCALE: String(SCALE) } })).outputFiles[0]!.contents);
const css = (await build({ stdin: { contents: (text(`${site}style.css`) + lanes).replaceAll('FONT_HOST', fonts.host!.replace('assets/', '')).replaceAll('FONT_MARTIAN', fonts.martian!.replace('assets/', '')), loader: 'css' }, minify: true, write: false })).outputFiles[0]!.text;
Object.assign(values, { fontHost: fonts.host!, fontMartian: fonts.martian!, css: put('assets', 'site', 'css', css), first: put('app', 'first', 'js', await bundle('first.ts')), main: put('app', 'site', 'js', await bundle('main.ts')) });
writeFileSync(`${out}index.html`, text(`${site}index.html`).replace(/\{\{(\w+)\}\}/g, (_, k: string) => { const v = values[k]; if (v === undefined || /NaN|undefined/.test(v)) throw new Error(`site/index.html asks for {{${k}}}: ${v}`); return v; }));
// Without this file, Cloudflare Pages answers each wrong address with the front page. The address can have any depth, so the links start at the root of the site.
const base = url ? new URL(url).pathname : '/';
writeFileSync(`${out}404.html`, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found: scuba-os</title>
<meta name="robots" content="noindex">
<link rel="icon" href="${base}assets/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${base}${values.css}">
</head>
<body class="lost">
<main><h1>This page does not exist.</h1><p>The computer is still here.</p><a class="act" href="${base}">Go to the computer</a></main>
</body>
</html>
`);
writeFileSync(`${out}computer/index.html`, text(`${dist}index.html`).replaceAll('="app/', '="../app/'));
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
for (const [k, v] of Object.entries(values)) if (!['log', 'cells', 'lanes', 'calls'].includes(k)) console.log(k.padEnd(14), v);
