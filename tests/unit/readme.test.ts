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
test('the agent guide lists the tools of the server, and the options of the program', () => {
  const guide = text('docs/MCP.md'), tools = [...text('native/src/mcp.rs').matchAll(/^\s*tool\("(\w+)"/gm)].map((m) => m[1]); assert.equal(tools.length, 12);
  assert.deepEqual([...guide.matchAll(/^\| `(\w+)` \|/gm)].map((m) => m[1]), tools); for (const m of guide.matchAll(/^\| `(--[\w-]+)/gm)) assert.ok(text('native/src/main.rs').includes(m[1]!), m[1]);
});
test('the times of the uses are the measured ones', () => {
  const u = JSON.parse(text('site/uses.json')) as Record<string, number>, s = (n: number, d: number) => (n / 1000).toFixed(d);
  for (const doc of [readme, text('docs/MCP.md')]) { assert.match(doc, new RegExp(`${u.trialCount} trials (?:in|took) ${s(u.trials!, 1)} s`)); assert.ok(doc.includes(s(u.ten!, 2)), 'ten machines'); assert.ok(doc.includes(`in ${u.hour} ms`), 'the hour'); } assert.ok(text('docs/MCP.md').includes(`ran in ${s(u.riscv!, 2)} seconds`));
});
test('docs/experiments.md is made from the recordings, and says what happened', async () => {
  const doc = text('docs/experiments.md'); assert.equal(doc, (await import('../../tools/scripts/experiment-story.ts')).page()); const { rules, generations, start, end } = JSON.parse(text('site/climb.json')) as { rules: object; start: { ms: number[] }; end: { lastTest: string }; generations: Array<{ best: number[]; tries: Array<{ verdict: string; ms: number[] }> }> }; assert.ok(rules && start); assert.equal(end.lastTest, 'passed');
  for (const g of generations) for (const t of g.tries) assert.equal(['kept', 'faster'].includes(t.verdict), t.verdict !== 'wrong' && t.ms.at(-1)! < g.best[0]!, 'a script is faster when its slowest time beats the fastest time of the best one');
});
test('docs/agent-sessions.md is made from the recordings', async () => { assert.equal(text('docs/agent-sessions.md'), (await import('../../tools/scripts/agent-story.ts')).sessions()); });
test('the links inside the agent guide lead somewhere', () => { const anchors = [...text('docs/MCP.md').matchAll(/^#+ (.+)$/gm)].map((m) => m[1]!.toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-')); for (const doc of [readme, text('docs/MCP.md'), text('site/index.html')]) for (const m of doc.matchAll(/(?:MCP\.md|\]\()#([\w-]+)/g)) if (m[0].startsWith('MCP') || doc.startsWith('# Give')) assert.ok(anchors.includes(m[1]!), m[1]); });
