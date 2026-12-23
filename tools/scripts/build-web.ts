/** Bundles the page and SDK into dist/. Run pack-images.ts first. */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync } from 'node:zlib';
import { build } from 'esbuild';
const root = fileURLToPath(new URL('../../', import.meta.url)), out = `${root}dist/`, app = `${out}app/`;
rmSync(app, { recursive: true, force: true }); mkdirSync(app, { recursive: true });
const bundle = async (entry: string, define: Record<string, string> = {}) => { const r = await build({ entryPoints: [`${root}web/src/${entry}.ts`], bundle: true, format: 'esm', target: ['chrome114', 'firefox125', 'safari17'], minify: true, write: false, define, legalComments: 'none' }); return Buffer.from(r.outputFiles[0]!.contents); };
const put = (name: string, ext: string, b: Uint8Array) => { const f = `${name}-${createHash('sha256').update(b).digest('hex').slice(0, 12)}.${ext}`; writeFileSync(app + f, b); return f; };
const vm = put('vm', 'js', await bundle('vm-worker')), render = put('render', 'js', await bundle('render-worker')), define = { VM_WORKER: `"./${vm}"`, RENDER_WORKER: `"./${render}"` };
const style = Buffer.from((await build({ stdin: { contents: readFileSync(`${root}web/public/style.css`, 'utf8'), loader: 'css' }, minify: true, write: false })).outputFiles[0]!.contents);
const page = put('page', 'js', await bundle('page', define)), css = put('style', 'css', style); writeFileSync(`${app}scuba.js`, await bundle('browser', define));
writeFileSync(`${out}index.html`, readFileSync(`${root}web/public/index.html`, 'utf8').replace('STYLE', `app/${css}`).replace('PAGE', `app/${page}`));
for (const f of ['_headers']) if (existsSync(`${root}web/public/${f}`)) cpSync(`${root}web/public/${f}`, out + f);
for (const f of readdirSync(app)) console.log(f, statSync(app + f).size, 'br', brotliCompressSync(readFileSync(app + f)).length);
