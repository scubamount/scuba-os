/** Collects the source of every program in the guest image, from the exact recipes of guest/packages.lock.
 *  Writes guest/NOTICES.txt (the license text of each part) and release/scuba-os-<version>-source.tar (complete source of the GPL and LGPL parts).
 *  Usage: node tools/scripts/source-bundle.ts. Needs curl, tar and git. Run tools/build.sh sources first. Downloads about 200 MB once. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url)), cache = `${root}build/dl/src/`, RELEASE = 'v3.25', COPYLEFT = /GPL|MPL/, version = (JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { version: string }).version;
const rows = (f: string) => readFileSync(`${root}guest/${f}`, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t'));
const get = (url: string, to: string) => { if (existsSync(to)) return; execFileSync('curl', ['-fsSL', '--retry', '3', '-A', 'generic-client', '-o', `${to}.part`, url], { stdio: ['ignore', 'ignore', 'pipe'] }); renameSync(`${to}.part`, to); };
interface Part { name: string; version: string; license: string; dir: string; files: string[] }
const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
if (git('status', '--porcelain', '--', 'guest', 'tools', ':!guest/NOTICES.txt').trim() && !process.argv.includes('--draft')) throw new Error('guest/ or tools/ has changes that are not committed. The bundle must hold the scripts that built the image. --draft makes only a draft.');
const parts: Part[] = []; mkdirSync(cache, { recursive: true });
for (const [name, ver, origin, commit, license] of rows('packages.lock') as string[][]) {
  const same = parts.find((p) => p.dir.endsWith(`/${origin}`)); if (same) { if (!same.name.split(', ').includes(name!)) same.name += `, ${name}`; continue; }
  const dir = `${cache}${origin}`; let recipe = '';
  for (const repo of ['main', 'community']) { // the recipe of this very build
    if (existsSync(`${dir}/APKBUILD`) && readFileSync(`${dir}/.commit`, 'utf8') === commit) break; const t = `${cache}${origin}.tgz`, x = `${cache}x-${origin}`; rmSync(t, { force: true }); rmSync(x, { recursive: true, force: true }); mkdirSync(x);
    try { get(`https://gitlab.alpinelinux.org/alpine/aports/-/archive/${commit}/aports-${commit}.tar.gz?path=${repo}/${origin}`, t); } catch (e) { rmSync(x, { recursive: true }); if (repo === 'main') continue; throw e; }  // a recipe is in one of the two
    execFileSync('tar', ['-xzf', t, '-C', x, '--strip-components', '1']); rmSync(t);
    if (existsSync(`${x}/${repo}/${origin}/APKBUILD`)) { rmSync(dir, { recursive: true, force: true }); renameSync(`${x}/${repo}/${origin}`, dir); writeFileSync(`${dir}/.commit`, commit!); } rmSync(x, { recursive: true });
  }
  recipe = readFileSync(`${dir}/APKBUILD`, 'utf8'); if (!recipe.includes(`pkgver=${ver!.replace(/-r\d+$/, '')}`)) throw new Error(`${origin}: the recipe is not for ${ver}`);
  const files: string[] = [];
  for (const [, sum, file] of /sha512sums="\n?([\s\S]*?)"/.exec(recipe)![1]!.matchAll(/([0-9a-f]{128})\s+(\S+)/g)) { const f = join(dir, file!); get(`https://distfiles.alpinelinux.org/distfiles/${RELEASE}/${file}`, f); if (createHash('sha512').update(readFileSync(f)).digest('hex') !== sum) throw new Error(`${origin}: ${file} has the wrong checksum`); files.push(f); }
  parts.push({ name: name!, version: ver!, license: license!, dir, files }); console.log('ok', origin, ver);
}
for (const [name, ver, , license, url] of rows('sources.lock') as string[][]) if (name !== 'zstd' && name !== 'libXfont') parts.push({ name: name!, version: ver!, license: license!, dir: '', files: [`${root}build/dl/${basename(url!)}`] });
parts.push({ name: 'libXfont', version: '1.5.4', license: 'MIT', dir: '', files: [`${root}build/dl/libXfont-1.5.4.tar.gz`] }); // TinyX and libXfont are one program, Xfbdev: libXfont is linked into it.
{ const [, commit, license] = rows('git.lock').find((r) => r[0] === 'tinyx')!, f = `${root}build/dl/tinyx-${commit!.slice(0, 7)}.tar`; git('--git-dir', `${root}build/dl/tinyx.git`, 'archive', '--prefix', 'tinyx/', '-o', f, commit!); parts.push({ name: 'tinyx', version: commit!.slice(0, 7), license: license!, dir: '', files: [f, `${root}build/dl/libXfont-1.5.4.tar.gz`] }); }

// The license texts, taken from the sources themselves.
const TEXT = /^[^/]+\/(?:[^/]*(?:COPYING|LICEN[CS]E|COPYRIGHT|Copyright)[^/]*|docs\/(?:FTL|GPLv2)\.TXT|LICENSES\/(?:preferred\/GPL-2\.0|exceptions\/Linux-syscall-note))$/i, seen = new Map<string, string>();
/** Programs with their license texts in other places. */
const ONLY: Record<string, RegExp> = { libuuid: /^[^/]+\/(?:libuuid\/COPYING|Documentation\/licenses\/COPYING\.BSD-3-Clause)$/ };
/** The X server has the notices of its first authors only at the top of its files. */
const heads = (tar: string) => { const all = execFileSync('tar', ['-xOf', tar, '--include=*.c', '--include=*.h'], { maxBuffer: 1 << 28 }).toString('latin1'), l = new Map<string, string>(); for (const [c] of all.matchAll(/\/\*[\s\S]*?\*\//g)) if (/copyright/i.test(c) && /permission|warranty/i.test(c)) { const t = c.replace(/^\/\*+|\*+\/$/g, '').replace(/^[ \t]*\*?[ \t]?/gm, '').trim(); l.set(t.replace(/\s+/g, ' '), t); } return [...l.values()]; };
let notices = `Licenses of the programs in the guest image of scuba-os ${version}\n\nThe complete source of the GPL and LGPL parts is in scuba-os-${version}-source.tar, at\nhttps://github.com/scubamount/scuba-os/releases/tag/v${version}\n`;
for (const p of parts.sort((a, b) => a.name.localeCompare(b.name))) {
  notices += `\n${'='.repeat(78)}\n${p.name} ${p.version}\nLicense: ${p.license}\n${'='.repeat(78)}\n`; let found = 0;
  for (const f of p.files.filter((x) => /\.(tar\.\w+|tgz|tbz2?)$/.test(x))) for (const n of execFileSync('tar', ['-tf', f], { encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').filter((x) => (ONLY[p.name] ?? TEXT).test(x))) {
    const t = execFileSync('tar', ['-xOf', f, n], { maxBuffer: 1 << 26 }).toString('utf8').replace(/\r/g, '').trim(), h = createHash('sha256').update(t).digest('hex'), file = n.replace(/^[^/]+\//, ''); if (!t) continue; found++;
    const first = seen.get(h); if (first) notices += `\n--- ${file}: the same text as in ${first}\n`; else { seen.set(h, `${p.name}, ${file}`); notices += `\n--- ${file}\n\n${t}\n`; }
  }
  if (p.name === 'tinyx') { const h = heads(p.files[0]!); if (h.length < 20) throw new Error('tinyx: its notices were not found'); notices += `\n--- Notices at the top of the source files\n\n${h.join('\n\n')}\n`; }
  if (!found) { console.log('no license file in', p.name); notices += '\nThe source has no separate license file. See the notices in its source files.\n'; }
}
writeFileSync(`${root}guest/NOTICES.txt`, notices);

// Complete source: the archives, their recipes and patches, and the scripts that build the image.
const name = `scuba-os-${version}-source`, out = `${root}release/`, tree = `${root}build/${name}/`; rmSync(tree, { recursive: true, force: true }); mkdirSync(tree, { recursive: true }); mkdirSync(out, { recursive: true });
const bundled = parts.filter((p) => COPYLEFT.test(p.license) && !/ OR /.test(p.license));
for (const p of bundled) if (p.dir) cpSync(p.dir, `${tree}${basename(p.dir)}`, { recursive: true }); else { mkdirSync(`${tree}${p.name}`); for (const f of p.files) cpSync(f, `${tree}${p.name}/${basename(f)}`); }
{ const f = `${root}build/${name}-scripts.tar`; git('archive', '-o', f, 'HEAD', 'guest', 'tools'); execFileSync('tar', ['-xf', f, '-C', tree]); for (const x of ['guest/images.lock', 'guest/packages.lock', 'tools/build.sh']) if (!existsSync(tree + x) && !process.argv.includes('--draft')) throw new Error(`${x} is not in the bundle`); }
writeFileSync(`${tree}README.txt`, `Source of the GPL and LGPL programs in scuba-os ${version}\n\n${bundled.map((p) => `${(p.dir ? basename(p.dir) : p.name).padEnd(12)} ${p.version.padEnd(12)} ${p.license}`).join('\n')}\n\nFolders of Alpine packages hold the recipe (APKBUILD), its patches and the original archive. Alpine built these programs from exactly these files.\nscuba-os itself builds linux, fox and tinyx. libXfont is linked into tinyx. guest/ has their configuration and patches, and tools/ has the scripts. tools/build.sh builds the image from the repository.\n`);
execFileSync('tar', ['--no-xattrs', '--uid', '0', '--gid', '0', '--uname', 'root', '--gname', 'root', '-cf', `${out}${name}.tar`, '-C', `${root}build`, name], { env: { ...process.env, COPYFILE_DISABLE: '1' } }); console.log(`${name}.tar`, (statSync(`${out}${name}.tar`).size / 1e6).toFixed(0), 'MB,', bundled.map((p) => p.name).join('; ')); console.log('NOTICES.txt', (notices.length / 1e3).toFixed(0), 'KB');
