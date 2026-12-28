/** Packs guest outputs into dist/images: zstd files, chunked disk images and manifest.json. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { constants, zstdCompressSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { ImageIndex } from '../../web/src/disk.ts';
import type { Manifest } from '../../web/src/machine.ts';
import { withWriter } from './web-writer.ts';
const root = fileURLToPath(new URL('../../', import.meta.url)), out = `${root}dist/images/`, CHUNK = 131072;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const z = (b: Uint8Array) => zstdCompressSync(b, { params: { [constants.ZSTD_c_compressionLevel]: 19 } });
mkdirSync(out, { recursive: true }); for (const f of readdirSync(out)) rmSync(out + f);
const put = (name: string, ext: string, b: Uint8Array) => { const file = `${name}-${sha(b).slice(0, 16)}.${ext}`; writeFileSync(out + file, b); return file; };
const packed = (name: string, path: string) => { const raw = readFileSync(root + path), c = z(raw); console.log(`${name}: ${raw.length} -> ${c.length}`); return { file: put(name, 'zst', c), size: raw.length }; };
const disk = (name: string, path: string): string | undefined => {
  if (!existsSync(root + path)) return undefined;
  const raw = readFileSync(root + path), parts: Buffer[] = [], chunks: ImageIndex['chunks'] = [];
  for (let o = 0; o < raw.length; o += CHUNK) { const b = raw.subarray(o, o + CHUNK); if (!b.some((v) => v)) { chunks.push([0, '']); continue; } const c = z(b); parts.push(c); chunks.push([c.length, sha(c).slice(0, 32)]); }
  const body = Buffer.concat(parts), hotFile = `${root}guest/out/${name}.hot.json`, hot = existsSync(hotFile) ? (JSON.parse(readFileSync(hotFile, 'utf8')) as number[]).filter((i) => i < chunks.length) : undefined;
  console.log(`${name}: ${raw.length} -> ${body.length} in ${parts.length} of ${chunks.length} chunks`);
  const index: ImageIndex = { format: 1, size: raw.length, chunkSize: CHUNK, file: put(name, 'scz', body), chunks, hot }; return put(name, 'json', Buffer.from(JSON.stringify(index)));
};
const m: Manifest = { version: 1, core: put('core', 'wasm', withWriter(readFileSync(`${root}build/core/core-switch.wasm`))), coreTail: put('core-tail', 'wasm', readFileSync(`${root}build/core/core-tail.wasm`)), zstd: put('zstd', 'wasm', readFileSync(`${root}build/core/zstd.wasm`)), kernel: packed('kernel', 'guest/out/Image'), initramfs: packed('initramfs', 'guest/out/initramfs.cpio'), root: disk('root', 'guest/out/root.erofs'), data: disk('data', 'guest/out/data.ext4') };
writeFileSync(`${out}manifest.json`, JSON.stringify(m, null, 1)); console.log(readdirSync(out).join('\n'));
