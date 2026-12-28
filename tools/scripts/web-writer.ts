import { readFileSync } from 'node:fs';

/** Keep the writer and its decoder in one content-addressed download. */
export function withWriter(core: Uint8Array) {
  const writer = readFileSync(new URL('../../emulator/webjit/writer.wasm', import.meta.url));
  const name = Buffer.from('scuba.writer'), section = [0];
  let size = 1 + name.length + writer.length;
  while (size >= 128) { section.push((size & 127) | 128); size >>>= 7; }
  section.push(size, name.length);
  return Buffer.concat([core, Buffer.from(section), name, writer]);
}
