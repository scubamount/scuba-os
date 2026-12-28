import assert from 'node:assert/strict';
import { Core, PAGE_FLAG } from '../../web/src/core.ts';

/** The code cache can differ. The guest and both dirty maps must agree after every slice. */
export function compareSlice(ref: Core, compiled: Core, budget: number, label: string) {
  assert.equal(compiled.x.sc_run(budget, 0), ref.x.sc_run(budget, 0), `${label}: return`);
  assert.equal(Buffer.compare(compiled.state, ref.state), 0, `${label}: CPU or devices`);
  const a = ref.u8.subarray(ref.ram, ref.ram + ref.ramBytes), b = compiled.u8.subarray(compiled.ram, compiled.ram + compiled.ramBytes);
  assert.equal(Buffer.compare(b, a), 0, `${label}: RAM`);
  const f = ref.pageFlags, g = compiled.pageFlags;
  for (let i = 0; i < f.length; i++) {
    if ((f[i]! ^ g[i]!) & (PAGE_FLAG.DIRTY | PAGE_FLAG.FB)) assert.fail(`${label}: dirty flags of page ${i}`);
  }
}
