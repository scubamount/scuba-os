/** Fails when a shipped part is over its budget. Budgets are for bytes on the wire. Usage: check-size.ts [--json] */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';
const dist = new URL('../../dist/', import.meta.url).pathname.replaceAll('%20', ' '), KB = 1000, MB = 1e6;
const manifest = JSON.parse(readFileSync(join(dist, 'images/manifest.json'), 'utf8')) as Record<string, string> & { kernel: { file: string }; initramfs: { file: string } };
const raw = (f: string) => readFileSync(join(dist, f));
/** A CDN compresses code. The guest images are Zstandard already and go out as they are. */
const br = (f: string) => { const b = raw(f); return brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }).length; };
const app = readdirSync(join(dist, 'app')).map((f) => `app/${f}`), root = (m: string) => (JSON.parse(raw(`images/${m}`).toString()) as { file: string }).file;
const core = Math.max(br(`images/${manifest.core}`), br(`images/${manifest.coreTail}`)), kernel = raw(`images/${manifest.kernel.file}`).length, initramfs = raw(`images/${manifest.initramfs.file}`).length;
const disks = [manifest.root!, manifest.data!].reduce((n, m) => n + raw(`images/${root(m)}`).length + br(`images/${m}`), 0), page = br('index.html') + app.reduce((n, f) => n + br(f), 0), zstd = br(`images/${manifest.zstd}`);
const rows: Array<[name: string, bytes: number, budget: number]> = [
  ['Core Wasm, larger of the two builds', core, 250 * KB],
  ['Page, workers and styles', page, 100 * KB],
  ['Zstandard decoder Wasm', zstd, 50 * KB],
  ['Kernel and initramfs', kernel + initramfs, 15 * MB],
  ['Whole desktop, every byte', core + page + zstd + kernel + initramfs + disks, 40 * MB],
];
if (process.argv.includes('--json')) console.log(JSON.stringify(Object.fromEntries(rows.map(([n, b]) => [n, b]))));
else for (const [n, b, max] of rows) console.log(`${b <= max ? 'ok  ' : 'OVER'} ${n.padEnd(38)} ${(b / KB).toFixed(1).padStart(9)} KB of ${(max / KB).toFixed(0).padStart(6)} KB`);
if (rows.some(([, b, max]) => b > max)) process.exit(1);
