/**
 * Turns the recorded experiments, site/climb.json and site/score.json, into parts of the website and into docs/experiments.md.
 *   node tools/scripts/experiment-story.ts    writes docs/experiments.md
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url)), json = <T>(f: string) => JSON.parse(readFileSync(`${root}site/${f}`, 'utf8')) as T;
interface Try { title: string; script: string; verdict: 'kept' | 'faster' | 'not faster' | 'wrong'; why: string; ms: number[]; copyMs: number }
interface Climb { made: { scuba: string; ideas: string; computer: string; power?: string }; rules: Rules; limits: Record<string, number | string>; start: { script: string; ms: number[]; again: number[] }; generations: Array<{ from: string; best: number[]; tries: Try[]; usd: number; seconds: number }>; end: { why: string; title: string; script: string; lastTest: string; ms: number[]; times: number; seconds: number; usd: number; machines: number } }
interface Rules { workload: { lines: number; different: number }; during: { files: string[] }; last: { files: string[] }; faster: string; start: string }
interface Attempt { passed: boolean; why: string; seconds: number; calls: number; usd: number; ms: number; script: string }
interface Score { made: { scuba: string; agent: string; computer: string; power?: string }; job: string; rules: Rules; limits: Record<string, number | string>; slowMs: number; times: number; agents: Array<{ id: string; tries: Attempt[] }> }
const climb = json<Climb>('climb.json'), score = json<Score>('score.json');

const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'), mid = (l: number[]) => [...l].sort((a, b) => a - b)[l.length >> 1]!, n0 = (v: number) => Math.round(v).toLocaleString('en-US');
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'], word = (n: number) => WORDS[n] ?? String(n), big = (t: string) => t.replace(/^./, (c) => c.toUpperCase());
const cents = (v: number) => (v < 0.995 ? `${Math.max(1, Math.round(v * 100))} cent${Math.round(v * 100) > 1 ? 's' : ''}` : `$${v.toFixed(2)}`), clock = (s: number) => (s < 90 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min${Math.round(s % 60) ? ` ${Math.round(s % 60)} s` : ''}`);
/** claude-haiku-5-5 is Claude Haiku 5.5. */
const named = (id: string) => { const m = /^claude-([a-z]+)-(\d+)-(\d+)/.exec(id); return m ? `Claude ${big(m[1]!)} ${m[2]}.${m[3]}` : id; };

// ---- the climb
const slow = mid(climb.start.again), up = (ms: number) => slow / ms, times = (ms: number) => n0(up(ms));
/** Each round times the best script again, and so does the end. A script that was kept has the speed of its last measurement, so its step and the result agree. */
const latest = (t: Try) => (t.verdict !== 'kept' ? t.ms : t.title === climb.end.title ? climb.end.ms : climb.generations.findLast((g) => g.from === t.title)?.best ?? t.ms);
/** What each winner found, in words for people who do not read scripts. The build stops when a winner has none. */
const FOUND: Record<string, string> = { 'Single awk hash-set pass': 'Remember each line', 'Cache raw lines before trimming': 'Skip repeats sooner', 'Fallback check inside the awk pass': 'Read the file only once', 'Trim with character tests, not regex': 'Tidy only the lines that need it' };
const found = (g: Climb['generations'][number]): string => { const w = g.tries.find((t) => t.verdict === 'kept'); if (!w) return 'Nothing faster'; if (!FOUND[w.title]) throw new Error(`site/climb.json: no plain words for "${w.title}"`); return FOUND[w.title]!; };
/** What happens to the scripts of a round, sentence by sentence, for people who see this for the first time. In front stands what the recording says about them, so the build stops when another recording needs other words. */
const last = (n: number) => climb.generations.slice(0, n).findLastIndex((g) => g.tries.some((t) => t.verdict === 'kept')) + 1, STAYS = '<mark>The third one stays</mark>.';
const TOLD: Array<[string, (n: number) => string[]]> = [
  ['kept slower wrong', () => ['One gives a wrong answer. One is right, but slower.', STAYS]],
  ['kept slower slower', () => ['Three more start from that winner.', 'All are right.', '<mark>The fastest one stays</mark>.']],
  ['close kept wrong', () => ['Three more.', 'One gives a wrong answer. One is no faster.', STAYS]],
  ['kept slower slower', () => ['Three more.', 'Two are slower.', STAYS]],
  ['close slower slower', (n) => ['Three more.', 'Two are slower. One is <mark>too close to call</mark>.', `The script from round ${last(n)} stays.`]],
  ['far far far', () => ['Three more.', 'All are much slower.', 'So <mark>the climb ends</mark>.']],
];
const kind = (t: Try, best: number) => (t.verdict === 'kept' || t.verdict === 'wrong' ? t.verdict : t.why.includes('noise') ? 'close' : mid(t.ms) > 3 * best && t.verdict === 'not faster' ? 'far' : 'slower');
const why = (g: Climb['generations'][number], i: number): string => { const is = g.tries.map((t) => kind(t, mid(g.best))).sort().join(' '), [want, says] = TOLD[i] ?? ['', () => []]; if (is !== want) throw new Error(`site/climb.json: round ${i + 1} is "${is}", and its words are for "${want}"`); return `<p class="why">${says(i + 1).map((s) => `<span>${s}</span>`).join(' ')}</p>`; };
const secs = (ms: number) => (ms >= 1000 ? (ms / 1000).toFixed(1) : (ms / 1000).toFixed(2));
const SAYS: Record<Try['verdict'], (t: Try) => string> = { kept: (t) => `${times(mid(latest(t)))} times faster. Kept.`, faster: (t) => `${times(mid(t.ms))} times faster, and not the best.`, 'not faster': (t) => `${times(mid(t.ms))} times faster. ${t.why.includes('noise') ? 'Too close to call.' : 'No gain.'}`, wrong: (t) => t.why };
/** The best speed after each round. It goes up in steps, on a scale where ten times more is always the same height. The numbers stand on the steps, and the build gives them their places. */
const HIGH = Math.max(2, Math.log10(climb.end.times) + 0.32), level = (v: number) => 4 + (Math.log10(Math.max(1, v)) / HIGH) * 92, COLUMNS = climb.generations.length + 1, middleOf = (i: number) => ((i + 0.5) / COLUMNS) * 100;
const wins = climb.generations.flatMap((g, i) => g.tries.filter((t) => t.verdict === 'kept').map((t) => ({ round: i + 1, ms: mid(latest(t)), up: up(mid(latest(t))) })));
function stairs(): string {
  const y = (v: number) => (100 - level(v)).toFixed(2), x = (i: number) => middleOf(i).toFixed(2); let best = 1, d = `M0 ${y(1)}`; const marks: string[] = [];
  climb.generations.forEach((g, i) => { best = wins.find((w) => w.round === i + 1)?.up ?? best; d += `H${x(i + 1)}V${y(best)}`; for (const t of g.tries) if (t.verdict !== 'wrong') marks.push(`<path class="${t.verdict === 'kept' ? 'win' : 'also'}" d="M${t.verdict === 'kept' ? x(i + 1) : (middleOf(i + 1) + 22 / COLUMNS).toFixed(2)} ${y(up(mid(latest(t))))}h0"/>`); });
  const data = climb.generations.map((g) => g.tries.map((t) => [t.verdict === 'wrong' ? 0 : up(mid(latest(t))), t.verdict === 'kept' ? 'kept' : t.verdict === 'wrong' ? 'wrong' : 'right']));
  return `<div class="stairs" aria-hidden="true" data-high="${HIGH.toFixed(4)}" data-rounds='${JSON.stringify(data)}'><p class="height"><b>${n0(climb.end.times)}x</b><small>faster</small></p><i class="from">${secs(slow)} s</i><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path class="best" d="${d}H100"/>${marks.join('')}</svg>${wins.map((w) => `<i class="to" data-on>${secs(w.ms)} s</i>`).join('')}</div>`;
}
/** The page allows no styles in its text, so these come into the style sheet. */
const signs = `${n0(climb.end.times)}x`.length, SIGN = signs > 4 ? 4.3 / signs : 1;  // the big number has its size for four signs, such as 103x
export const climbStyles = () => `\n/* Made by experiment-story.ts from site/climb.json. */\n.board{--n:${COLUMNS};--sign:${SIGN.toFixed(2)}}\n.way{--rounds:${climb.generations.length}}\n${wins.map((w, i) => `.stairs .to:nth-of-type(${i + 2}){left:${middleOf(w.round).toFixed(2)}%;bottom:${level(w.up).toFixed(2)}%}`).join('\n')}\n.stairs .from{bottom:${level(1).toFixed(2)}%}\n`;
const rounds = () => climb.generations.map((g, i) => `<li><h3>Round ${i + 1}</h3><p class="idea"${g.tries.some((t) => t.verdict === 'kept') ? ' data-won' : ''}>${esc(found(g))}</p><ul>${g.tries.map((t) => `<li data-end="${t.verdict === 'kept' ? 'kept' : t.verdict === 'wrong' ? 'wrong' : 'right'}"><span>${esc(t.title)}: ${esc(SAYS[t.verdict](t))}</span></li>`).join('')}</ul>${why(g, i)}</li>`).join('\n');

// ---- the same job for each agent
const seconds = score.agents.flatMap((a) => a.tries.map((t) => t.seconds)), LAST = Math.ceil(Math.max(...seconds) / 20) * 20;
/** Each try stands at the second when it was done. Tries that would touch stand under each other. */
const placed = score.agents.map(({ tries }) => { const ends: number[] = []; return tries.toSorted((a, b) => a.seconds - b.seconds).map((t) => { const at = (t.seconds / LAST) * 100; let row = ends.findIndex((e) => at - e > 4.4); if (row < 0) row = ends.length; ends[row] = at; return { t, at, row }; }); });
const rows = () => score.agents.map(({ id, tries }, i) => { const right = tries.filter((t) => t.passed).length; return `<li><h3>${named(id)}</h3><div class="tries" aria-hidden="true">${placed[i]!.map(({ t }) => `<i data-at="${t.seconds}" data-on${t.passed ? ' data-right' : ''}></i>`).join('')}</div><p class="of"><b>${right} of ${tries.length}</b> right</p><p><b>${clock(mid(tries.map((t) => t.seconds)))}</b> to finish</p><p><b>${mid(tries.map((t) => t.calls))}</b> calls</p><p><b>${cents(mid(tries.map((t) => t.usd)))}</b> a try</p></li>`; }).join('\n');
const EACH = LAST > 300 ? 2 : 1, MINUTES = Array.from({ length: Math.floor(LAST / 60 / EACH) + 1 }, (_, i) => i * EACH);
const minutes = () => MINUTES.map((m) => `<span>${m ? `${m} min` : '0'}</span>`).join('');
const deep = (l: typeof placed[number]) => Math.max(...l.map((p) => p.row)) + 1;
export const raceStyles = () => `.race{--most:${Math.max(...placed.map(deep))}}\n${placed.map((l, i) => `.table li:nth-child(${i + 1}){--rows:${deep(l)}}\n`).join('')}${placed.map((l, i) => l.map(({ at, row }, k) => `.table li:nth-child(${i + 1}) i:nth-child(${k + 1}){left:${at.toFixed(2)}%;--row:${row}}`).join('\n')).join('\n')}\n${MINUTES.map((m, i) => `.axis span:nth-child(${i + 1}){left:${((m * 6000) / LAST).toFixed(2)}%}`).join('\n')}\n`;

/** A number and its unit stay on one line. */
const whole = (t: string) => t.replaceAll(' ', '&nbsp;');
/** The parts of the website. */
export function experiments(): Record<string, string> {
  if (climb.end.lastTest !== 'passed') throw new Error('site/climb.json: the winner failed the last test'); const tried = climb.generations.reduce((n, g) => n + g.tries.length, 0); if (secs(score.slowMs) !== secs(slow)) throw new Error('site/score.json and site/climb.json give the slow script two times');
  return { stairs: stairs(), rounds: rounds(), climbScript: esc(climb.end.script.trimEnd()), climbTimes: n0(climb.end.times), climbRounds: word(climb.generations.length), climbRoundsBig: big(word(climb.generations.length)), climbWon: word(wins.at(-1)!.round), climbEnd: `<span>The script from round ${wins.at(-1)!.round} <mark>passes the harder test</mark>, and the answer is the same.</span>`, climbSeconds: whole(clock(climb.end.seconds)), climbMinutes: whole(`${Math.round(climb.end.seconds / 60)} minutes`), climbCost: whole(cents(climb.end.usd)), climbCopies: word(Number(climb.limits.copies)), climbTried: String(tried), slow: secs(slow), fast: secs(mid(climb.end.ms)), scoreRows: rows(), scoreLast: String(LAST), scoreMinutes: minutes(), scoreTries: word(score.agents[0]!.tries.length), scoreAgents: word(score.agents.length), scoreAgentsBig: big(word(score.agents.length)), scoreTimes: String(score.times) };
}

// ---- docs/experiments.md
const fence = (t: string, kind = 'sh') => `~~~~${kind}\n${t.trimEnd()}\n~~~~`, list = (l: string[]) => l.map((x) => `- ${x}`).join('\n'), num = (v: number) => (v < 100 ? v.toFixed(1) : n0(v)), ms = (l: number[]) => (l.length ? `${num(mid(l))} ms (${num(l[0]!)} to ${num(l.at(-1)!)})` : 'not timed');
export function page(): string {
  const c = climb, s = score, power = c.made.power ? `, ${c.made.power}` : '';
  return `# Experiments, every step

Two experiments with \`scuba mcp\`, each from one real run. The scripts, the times, the costs and the verdicts come straight from the recordings, [site/climb.json](../site/climb.json) and [site/score.json](../site/score.json). \`tools/scripts/experiment-story.ts\` writes this file.

Both use the same small job: a script prints each line of a file once, in the order it first appears, and it is slow.

${fence(c.start.script)}

## The rules

The test stays outside the machines. It puts an input file in, runs the script, takes the answer out and compares it. So a script cannot see the right answers, and it cannot change the test.

${list([`**The times** come from a file of ${n0(c.rules.workload.lines)} lines, ${c.rules.workload.different} of them different. Each answer is checked in the timed runs too. A quick script runs several times for one measurement, about a third of a second. There are five measurements, or three for a slow script, and the number is the middle one.`, `**The answers** must also be right on ${c.rules.during.files.length} small files, written by hand: ${c.rules.during.files.join(', ')}.`, `**The last test** adds ${c.rules.last.files.length} files that no round has used: ${c.rules.last.files.join(', ')}.`, `**Faster** means more than luck: the slowest measurement must beat the fastest measurement of the best script so far, and that one is timed again in every round.`, `**A clean start:** before each run, the machine goes back to a snapshot. That takes about a millisecond. So nothing can stay from an earlier run: no file, no program, and no saved answer.`])}

The small files matter. \`read\` drops spaces and tabs at the ends of a line, so the slow script does too. The well-known \`awk '!seen[$0]++'\` keeps them. It is fast, it is right on the ${n0(c.rules.workload.lines)} lines, and it is wrong.

No file has a line that starts with a dash. The slow script goes wrong there itself: \`grep\` and \`echo\` take such a line for an option. So these tests say nothing about that case.

## Hill climb

\`\`\`bash
node tools/scripts/climb.ts
\`\`\`

Each round asks a model for ${word(Number(c.limits.copies))} new scripts, copies the best machine once for each of them, tests the copies, keeps the fastest right one and deletes the rest. The next round starts from the winner. The model has no tools: it writes scripts, and it hears what happened to them. ${named(c.made.ideas)} wrote these.

The climb always ends. The limits of this run: ${c.limits.generations} rounds, ${c.limits.minutes} minutes, ${c.limits.usd} dollar${c.limits.usd === 1 ? '' : 's'}, ${c.limits.runSeconds} seconds for a script, ${c.limits.memoryMb} MB for a machine, and no network. It also ends when ${word(Number(c.limits.dry))} rounds find nothing faster.

**The result:** from ${ms(c.start.again)} to ${ms(c.end.ms)}, ${n0(c.end.times)} times faster, in ${c.generations.length} rounds and ${clock(c.end.seconds)}. It used ${c.end.machines} machines and ${cents(c.end.usd)}. ${c.end.why.replace(/^Two generations in a row brought nothing faster/, 'The last two rounds found nothing faster').replace('generations', 'rounds').replace('generation', 'round')} The winner passed the last test in a new machine. Each round times the best script again, and the end times both scripts again. The website shows the last time of each winner. Measured on an ${c.made.computer}${power}.

${fence(c.end.script)}

${c.generations.map((g, i) => `### Round ${i + 1}, from "${g.from}"\n\n${g.tries.map((t) => `**${t.title}:** ${t.verdict === 'wrong' ? `out. ${t.why}` : `${ms(t.ms)}. ${t.why}`} Its copy was ready in ${t.copyMs} ms.\n\n${fence(t.script)}`).join('\n\n')}`).join('\n\n')}

## Same job, same start

\`\`\`bash
node tools/scripts/score.ts
\`\`\`

One machine gets the files, and each try is a copy of its snapshot. An agent reaches only its own copy, with four tools: \`exec\`, \`write_file\`, \`read_file\` and \`list_files\`. When it has ended, the rules above judge its script in a new machine. Nothing else that the agent left can help it, and no agent sees the small files.

**The job, word for word**

> ${s.job}

| Agent | Right | Time | Calls | Cost |
|---|---|---|---|---|
${s.agents.map((a) => `| ${named(a.id)} | ${a.tries.filter((t) => t.passed).length} of ${a.tries.length} | ${clock(mid(a.tries.map((t) => t.seconds)))} | ${mid(a.tries.map((t) => t.calls))} | $${mid(a.tries.map((t) => t.usd)).toFixed(3)} |`).join('\n')}

Time, calls and cost are the middle of ${word(s.agents[0]!.tries.length)} tries. The cost is what ${s.made.agent} reported. All ${word(s.agents.reduce((n, a) => n + a.tries.length, 0))} tries ran at the same moment, on an ${s.made.computer}${s.made.power ? ` ${s.made.power.replace(',', ' and')}` : ''}, where the slow script took ${(s.slowMs / 1000).toFixed(1)} seconds. ${big(word(s.agents[0]!.tries.length))} tries of one small job do not rank these models. They show how to compare them: from the same moment, with the same test.

${s.agents.map((a) => `### ${named(a.id)}\n\n${a.tries.map((t, i) => `<details>\n<summary>Try ${i + 1}: ${t.passed ? `right, ${n0(s.slowMs / t.ms)} times faster` : esc(t.why)} ${clock(t.seconds)}, ${t.calls} calls, $${t.usd.toFixed(3)}</summary>\n\n${fence(t.script || '(no script)')}\n\n</details>`).join('\n\n')}`).join('\n\n')}
`;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) { writeFileSync(`${root}docs/experiments.md`, page()); console.log('docs/experiments.md'); }
