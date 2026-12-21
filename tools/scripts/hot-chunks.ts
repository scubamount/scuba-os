/** Boots the desktop once and records which image chunks it reads. pack-images.ts puts the list in the index, so browsers can fetch them early and in few requests. */
import { writeFileSync } from 'node:fs';
import { launch } from '../../web/src/node.ts';
const vm = await launch({ mode: 'desktop', clock: 'virtual' }); await vm.waitForIdle(); const lists = await vm.touchedChunks(); vm.kill();
for (const [i, name] of ['root', 'data'].entries()) { const l = [...new Set(lists[i])].sort((a, b) => a - b); writeFileSync(new URL(`../../guest/out/${name}.hot.json`, import.meta.url), JSON.stringify(l)); console.log(name, l.length, 'chunks'); }
