/**
 * Records what the site shows, from the real product, into site/assets/. Nothing in there is drawn or typed by hand.
 * Run it after a build: `npm run site:capture`. It needs dist/, the `scuba` binary and cwebp.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, deflateSync } from 'node:zlib';
import { launch } from '../../web/src/node.ts';
import { compose, line, SIZE } from '../../site/scene.ts';

const root = fileURLToPath(new URL('../../', import.meta.url)), out = `${root}site/assets/`;
mkdirSync(out, { recursive: true });
const screen = (name: string, png: Uint8Array) => { const t = `${tmpdir()}/scuba-${process.pid}.png`; writeFileSync(t, png); execFileSync('cwebp', ['-quiet', '-lossless', '-z', '9', t, '-o', `${out}${name}.webp`]); rmSync(t); console.log(`${name}.webp`); };
const put = (name: string, data: Uint8Array | string) => { writeFileSync(out + name, data); console.log(name.padEnd(20), data.length); };
const idle = { quietMs: 300, timeoutMs: 20_000 };

/** A PNG with a palette. The values from 0 to 255 are cut into equal parts, and each part gets one flat colour. */
function shades(px: Uint8Array, w: number, h: number, steps: string[]): Buffer {
  const crc = (b: Uint8Array) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
  const chunk = (t: string, d: Uint8Array) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length); b.write(t, 4, 'latin1'); b.set(d, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 3, 0, 0, 0], 8); const colours = Buffer.from(Array.from({ length: 256 }, (_, i) => steps[Math.floor((i * steps.length) / 256)]!.slice(1)).join(''), 'hex');
  const raw = Buffer.alloc((w + 1) * h); for (let y = 0; y < h; y++) raw.set(px.subarray(y * w, (y + 1) * w), y * (w + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('PLTE', colours), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())]);
}

const manifest = JSON.parse(readFileSync(`${root}dist/images/manifest.json`, 'utf8')) as { core: string };

// The processor, as it goes over the network: one pixel for each byte.
{ const b = brotliCompressSync(readFileSync(`${root}dist/images/${manifest.core}`)), w = 186, h = Math.floor(b.length / w); put('bytes.png', shades(b.subarray(0, w * h), w, h, ['#22282D', '#6B3A24', '#B5572C', '#FF7839'])); }

// The machine of the first screen: its picture, its memory, its disk and its log.
{
  const vm = await launch({ mode: 'desktop', ...SIZE }); await vm.waitForIdle(idle); screen('empty', await vm.screenshot());
  put('log.txt', (await vm.exec('dmesg')).stdout);
  const chunks = await vm.touchedChunks(), index = JSON.parse(readFileSync(`${root}dist/images/${(manifest as unknown as { root: string }).root}`, 'utf8')) as Record<string, unknown>;
  const total = (index.offsets as number[] | undefined)?.length ?? (Object.values(index).find((v) => Array.isArray(v)) as unknown[]).length;
  put('disk.json', JSON.stringify({ total, bytes: 131_072, read: chunks[0]!.sort((a, b) => a - b) }));
  await compose(vm); screen('poster', await vm.screenshot());
  const { pages, ramMib } = await vm.exportSnapshot(), map = new Uint8Array(ramMib * 256); for (const p of pages) map[p] = 255; put('memory.png', shades(map, 256, map.length / 256, ['#3A4147', '#FFFFFF'])); put('memory.json', JSON.stringify({ used: pages.length, total: map.length }));
  const s = await vm.snapshot(); await vm.type('rm -rf /*\n'); await vm.waitForIdle({ quietMs: 700, timeoutMs: 30_000 }); await line(vm, 'ls'); await line(vm, 'uname'); screen('wrecked', await vm.screenshot());
  console.log('restore', await vm.restore(s.id)); vm.kill();
}
