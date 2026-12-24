/**
 * A hill climb in generations, from outside, with the tools that `scuba mcp` has. The website and docs/experiments.md show one run.
 *   node tools/scripts/climb.ts [--generations 6] [--copies 3] [--dry 2] [--minutes 15] [--usd 1] [--model haiku] [--ideas file.json] [--out site/climb.json]
 * Each generation: ask for new scripts, copy the best machine once for each of them, test the copies with fixed rules, keep the fastest right one, and delete the rest.
 * Each round also times the best script again, next to the new ones, and the end times the slow script again. So a computer that changes its speed cannot make a script look faster.
 * It always ends: after so many generations, minutes or dollars, or when the last few of them (--dry) found nothing faster. --ideas takes the scripts from a file and asks no model.
 * It needs the scuba program, dist/ and, without --ideas, `claude`, signed in. The model gets no tools. It only writes scripts.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { parseArgs } from 'node:util';
import { CASES, clock, connect, faster, judge, LIMIT, middle, power, root, RULES, sha, SLOW, WORK } from './once.ts';

const { values: o } = parseArgs({ options: { generations: { type: 'string', default: '6' }, copies: { type: 'string', default: '3' }, dry: { type: 'string', default: '2' }, minutes: { type: 'string', default: '15' }, usd: { type: 'string', default: '1' }, model: { type: 'string', default: 'haiku' }, ideas: { type: 'string' }, out: { type: 'string', default: 'site/climb.json' } } });
const limits = { generations: Number(o.generations), copies: Number(o.copies), dry: Number(o.dry), minutes: Number(o.minutes), usd: Number(o.usd), runSeconds: LIMIT / 1000, memoryMb: 128, network: 'none' };
if (!(limits.generations > 0 && limits.copies > 0 && limits.copies < 7 && limits.dry > 0 && limits.minutes > 0 && limits.usd > 0)) throw new Error('Each limit must be a number above 0, with at most 6 copies.');

export interface Try { title: string; script: string; sha256: string; vm: string; copyMs: number; verdict: 'kept' | 'faster' | 'not faster' | 'wrong'; why: string; ms: number[] }
export interface Generation { from: string; best: number[]; tries: Try[]; usd: number; seconds: number }
interface Idea { title: string; script: string }
class Late extends Error {}
const began = performance.now(), minutes = () => (performance.now() - began) / 60_000, tidy = (t: string) => `${t.replaceAll('\r', '').trimEnd()}\n`;
const { call, stop } = await connect(), history: Generation[] = []; let usd = 0, by = 'a file';

// ---- the start: the slow script must pass its own rules
const first = String((await call<{ vm: string }>('vm_create', { mode: 'shell' })).vm), wrong = await judge(call, first, SLOW, [WORK, ...CASES.during, ...CASES.last]); if (wrong) throw new Error(`The rules do not fit the slow script. ${wrong}`);
let best = { vm: first, title: 'The slow script', script: SLOW, ms: await clock(call, first, SLOW) }; const start = best.ms; console.log(`start: ${middle(start)} ms`);

// ---- where new scripts come from
const given = o.ideas ? (JSON.parse(readFileSync(o.ideas, 'utf8')) as Idea[][]) : undefined;
const said = () => history.flatMap((g, i) => g.tries.map((t) => `- Generation ${i + 1}, "${t.title}": ${t.verdict === 'wrong' ? t.why : `${middle(t.ms)} ms. ${t.why}`}\n${t.script.replace(/^/gm, '    ')}`)).join('\n');
const ask = () => `Make a shell script faster. A controller tests your scripts in a small Linux machine and tells you the results in the next round. You cannot run anything yourself.

The original script:

${SLOW}
It reads in.txt and writes out.txt in its working folder. Your script must write exactly the same out.txt as the original does, for any text file that ends with a newline.

The machine has one emulated RISC-V core with about 300 million instructions a second, and only BusyBox v1.38: sh (ash), awk, sed, sort, uniq, grep, cut, tr, nl, cat, tac, paste, comm, head, tail, xargs. There is no Python, no Perl and no compiler. The time is measured on a file of 3,000 short lines, 400 of them different. The start of a program costs a few milliseconds.

The best script so far, ${middle(best.ms)} ms:

${best.script}
${history.length ? `Tried before:\n\n${said()}\n` : ''}
Write ${limits.copies} new scripts. Each has another idea for how to be faster than the best one, and none repeats a script from before. The title says the idea in at most six plain words.`;
const shape = { type: 'object', additionalProperties: false, required: ['ideas'], properties: { ideas: { type: 'array', minItems: limits.copies, maxItems: limits.copies, items: { type: 'object', additionalProperties: false, required: ['title', 'script'], properties: { title: { type: 'string', maxLength: 60 }, script: { type: 'string', maxLength: 4000 } } } } } };
async function ideas(): Promise<Idea[]> {
  if (given) return given[history.length] ?? [];
  const cwd = `${root}build/agents/empty`; mkdirSync(cwd, { recursive: true }); const p = spawn('claude', ['-p', '--model', o.model, '--output-format', 'json', '--setting-sources', 'project', '--strict-mcp-config', '--tools', '', '--no-session-persistence', '--max-budget-usd', (limits.usd - usd).toFixed(4), '--json-schema', JSON.stringify(shape)], { cwd, stdio: ['pipe', 'pipe', 'inherit'] });
  let out = '', late = false; const timer = setTimeout(() => { late = true; p.kill(); }, Math.max(1000, (limits.minutes - minutes()) * 60_000)); p.stdout.on('data', (b: Buffer) => { out += b; }); p.stdin.on('error', () => {}).end(ask()); const code = await new Promise((ok) => p.on('exit', ok)); clearTimeout(timer); if (late) throw new Late(); if (code !== 0) throw new Error(`claude stopped with ${String(code)}: ${out.slice(0, 400)}`);
  const r = JSON.parse(out) as { structured_output: { ideas: Idea[] }; total_cost_usd: number; modelUsage: Record<string, unknown> }; usd += r.total_cost_usd; by = Object.keys(r.modelUsage)[0]!; return r.structured_output.ideas;
}

// ---- the climb
let empty = 0, why = '';
for (;;) {
  if (history.length === limits.generations) { why = `It stopped after ${limits.generations} generations, its limit.`; break; } if (minutes() > limits.minutes) { why = `It stopped after ${limits.minutes} minutes, its limit.`; break; } if (usd >= limits.usd) { why = `It stopped at ${limits.usd} dollars, its limit.`; break; }
  const t = performance.now(), paid = usd, fresh = await ideas().catch((e: Error) => { if (e instanceof Late) return undefined; throw e; }); if (!fresh) { why = `It stopped after ${limits.minutes} minutes, its limit.`; break; }
  const list = fresh.slice(0, limits.copies).map((i) => ({ title: i.title.trim(), script: tidy(i.script) })); if (!list.length) { why = 'There were no more ideas.'; break; }
  const { snapshot } = await call<{ snapshot: string }>('snapshot', { vm: best.vm }), known = new Set(history.flatMap((g) => g.tries.map((x) => x.sha256)));
  const tries: Try[] = await Promise.all(list.map(async (i) => { const t0 = performance.now(), { vm } = await call<{ vm: string }>('vm_fork', { vm: best.vm, snapshot }), copyMs = Math.round(performance.now() - t0), id = sha(i.script), bad = known.has(id) ? 'It is a script from before.' : await judge(call, vm, i.script, [WORK, ...CASES.during]).catch((e: Error) => `It broke the test: ${e.message.slice(0, 120)}`); return { ...i, sha256: id, vm, copyMs, verdict: bad ? 'wrong' : 'not faster', why: bad ?? '', ms: [] }; }));
  if (history.length) best.ms = await clock(call, best.vm, best.script);
  for (const x of tries) if (x.verdict !== 'wrong') try { x.ms = await clock(call, x.vm, x.script); if (faster(x.ms, best.ms)) x.verdict = 'faster'; } catch (e) { x.verdict = 'wrong'; x.why = (e as Error).message.slice(0, 120); }  // one after the other, so that the copies do not slow each other down
  const win = tries.filter((x) => x.verdict === 'faster').sort((a, b) => middle(a.ms) - middle(b.ms))[0];
  for (const x of tries) if (x === win) { x.verdict = 'kept'; x.why = 'Right, and the fastest.'; } else if (x.verdict === 'faster') x.why = 'Right, but another copy is faster.'; else if (x.verdict === 'not faster') x.why = middle(x.ms) < middle(best.ms) ? 'Right, but the gain is within the noise.' : 'Right, but not faster.';
  history.push({ from: best.title, best: best.ms, tries, usd: Math.round((usd - paid) * 1e4) / 1e4, seconds: Math.round((performance.now() - t) / 100) / 10 });
  for (const x of tries) if (x !== win) await call('vm_kill', { vm: x.vm }); if (win) { await call('vm_kill', { vm: best.vm }); best = { vm: win.vm, title: win.title, script: win.script, ms: win.ms }; } empty = win ? 0 : empty + 1;
  console.log(`generation ${history.length}: ${tries.map((x) => `${x.title} [${x.verdict}${x.ms.length ? ` ${middle(x.ms)} ms` : ''}] ${x.why}`).join(' | ')}`);
  if (empty === limits.dry) { why = `${['', 'The last generation', 'The last two generations', 'The last three generations'][empty] ?? `The last ${empty} generations`} found nothing faster.`; break; }
}

// ---- the end: the winner in a new machine, with files that no generation has seen
const last = String((await call<{ vm: string }>('vm_create', { mode: 'shell' })).vm), fails = await judge(call, last, best.script, [WORK, ...CASES.during, ...CASES.last]), end = fails ? [] : await clock(call, last, best.script), again = await clock(call, last, SLOW), drift = Math.abs(middle(again) / middle(start) - 1), left = (await call<{ machines: unknown[] }>('vm_list')).machines.length; stop(); if (drift > 0.1) throw new Error(`The computer changed its speed during the run: the slow script took ${middle(start)} ms at the start and ${middle(again)} ms at the end. Run it again.`);
const git = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
const out = {
  about: 'One run of tools/scripts/climb.ts. Each script, time and verdict is from that run. Times are milliseconds for one run of a script, from fast to slow.',
  made: { scuba: execFileSync(`${root}native/target/release/scuba`, ['--version'], { encoding: 'utf8' }).trim(), commit: git('rev-parse', 'HEAD'), ideas: by, computer: cpus()[0]!.model, power: power() }, rules: RULES, limits, start: { script: SLOW, sha256: sha(SLOW), ms: start, again }, generations: history,
  end: { why, title: best.title, script: best.script, sha256: sha(best.script), lastTest: fails ?? 'passed', ms: end, times: end.length ? Math.round(middle(again) / middle(end)) : 0, seconds: Math.round((performance.now() - began) / 1000), usd: Math.round(usd * 1e4) / 1e4, machines: history.reduce((n, g) => n + g.tries.length, 2), left },
};
writeFileSync(o.out.startsWith('/') ? o.out : `${root}${o.out}`, `${JSON.stringify(out, null, 1)}\n`); console.log(`${why} ${best.title}: ${end.length ? `${middle(end)} ms, ${out.end.times} times faster` : fails}. ${out.end.seconds} s, ${out.end.machines} machines, ${out.end.usd} dollars.`);
