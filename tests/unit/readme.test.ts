/** The README repeats measured numbers. This keeps them equal to the measurements. */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
const root = new URL('../../', import.meta.url), text = (f: string) => readFileSync(new URL(f, root), 'utf8'), readme = text('README.md');
const cells = (l: string) => l.split('|').slice(2, -1).map((c) => c.trim()), row = (doc: string, start: string) => cells(doc.split('\n').find((l) => l.startsWith(`| ${start}`))!);
test('the README has the medians of docs/BENCHMARKS.md', () => {
  for (const [mine, theirs] of [['Start Linux', 'Boot to a shell'], ['Start the desktop', 'Boot to the desktop'], ['Take a snapshot', 'Snapshot, ms'], ['Go back', 'Restore, ms'], ['Key press', 'Key to character']] as const) {
    const m = row(text('docs/BENCHMARKS.md'), theirs).map((c) => /\*\*([\d.]+)\*\*/.exec(c)?.[1]), want = [m[0], m[2], m[3], m[4]];  // without Node
    row(readme, mine).forEach((c, i) => { const n = /^([\d.]+) ms$/.exec(c)?.[1]; assert.equal(n === undefined, want[i] === undefined, `${mine}: ${c}`); if (n) assert.equal(n, Number(want[i]).toFixed(n.split('.')[1]?.length ?? 0), mine); });
  }
});
test('every file that the README names is there', () => { const named = [...readme.matchAll(/\]\((?!http)([^)#]+)\)|(?:src|srcset)="([^"]+)"/g)].map((m) => m[1] ?? m[2]!); assert.ok(named.length > 25); for (const f of named) assert.ok(existsSync(new URL(f, root)), f); });
test('every picture in docs/media is used', () => { for (const f of readdirSync(new URL('docs/media/', root))) assert.ok(readme.includes(`docs/media/${f}`), f); });
