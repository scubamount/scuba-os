/** Turns the recorded sessions in site/agents.json into the agent parts of the website. It stops when the words on the page do not fit the recordings. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export interface Call { tool: string; args: Record<string, unknown>; ms: number; error?: true; result: Record<string, unknown> }
export interface Run { request: string; calls: Call[]; answer: string }
export const runs = (JSON.parse(readFileSync(`${root}site/agents.json`, 'utf8')) as { runs: Record<string, Run> }).runs;
/** The tools that the server really has, in its own order. */
export const TOOLS = [...readFileSync(`${root}native/src/mcp.rs`, 'utf8').matchAll(/^\s*tool\("(\w+)"/gm)].map((m) => m[1]!);

/** The sessions on the page. `key` is the step that the page shows before the session plays. `quote` is a part of the agent's answer, word for word. */
const SHOWN = [
  { id: 'gui', name: 'Use a program', key: 4, quote: 'The shopping list is saved as `/root/list.txt`, and a command shows the file is right.' },
  { id: 'bug', name: 'Keep a bug', key: 2, quote: 'The fixed script works on a copy, and the first machine still fails.' },
  { id: 'audit', name: 'Vet an installer', key: 3, quote: 'Lines 5 and 6 don\'t fit: an installer for a "hello" command has no reason to change `/etc/hosts` or delete a system log.' },
  { id: 'sh', name: 'Test a script', key: 2, quote: "No, it doesn't work. It runs without an error, but the output is wrong." },
  { id: 'risk', name: 'Break Linux', key: 8, quote: 'I deleted `/usr` on a 960×640 desktop machine in scuba, checked what broke, restored the machine from a snapshot, and confirmed it works again.' },
];
const GROUPS: Array<[string, Record<string, string>]> = [
  ['Make', { vm_create: 'Start a desktop, or only a shell.', vm_list: 'See each machine and its snapshots.', vm_kill: 'Delete a machine, even one that hangs.' }],
  ['Run', { exec: 'Run a command. Get its exit code, output and errors.', write_file: 'Put a file in.', read_file: 'Get a file out.', list_files: 'List a folder.' }],
  ['See and act', { screenshot: 'Get a picture, and the place of each window.', act: 'Click, type, drag and scroll, then look again.' }],
  ['Go back', { snapshot: 'Save memory, programs and disk.', restore: 'Put all of it back.', vm_fork: 'Start a second machine from the same moment.' }],
];

const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'), code = (t: string) => esc(t).replace(/`([^`]+)`/g, '<code>$1</code>'), cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}\n(cut here)` : t);
export const took = (v: number) => (v < 10 ? `${v.toFixed(1)} ms` : v < 10_000 ? `${Math.round(v).toLocaleString('en-US')} ms` : `${(v / 1000).toFixed(1)} s`);
/** One line for a call: what the agent asked for. */
export function brief({ tool, args }: Call): string {
  const a = args as Record<string, string>;
  if (tool === 'act') return (args.actions as Array<Record<string, unknown>>).map((x) => (x.type === 'type' ? `type "${String(x.text).trim().replaceAll('\n', ' ')}"` : x.type === 'click' ? `click ${String(x.x)}, ${String(x.y)}` : x.type === 'key' ? String(x.keys) : '')).filter(Boolean).join(', ');
  if (tool === 'vm_create') return [a.mode ?? 'desktop', a.width && `${a.width} x ${a.height}`].filter(Boolean).join(', ');
  return (a.command ?? a.path ?? a.snapshot ?? a.label ?? a.vm ?? '').split('\n').find((l) => l.trim() && !l.startsWith('#') && l !== 'set -x') ?? '';
}
/** What the agent got back, as text. */
export function back({ tool, args, result }: Call): string {
  if (tool === 'exec') { const r = result as { stdout: string; stderr: string; exit_code: number }; return `${[r.stdout, r.stderr].map((t) => t.trimEnd()).filter(Boolean).join('\n') || '(no output)'}\nexit code ${r.exit_code}`; }
  return Object.entries(result).filter(([k]) => !(tool === 'vm_create' && k === 'state')).map(([k, v]) => `${k}: ${Array.isArray(v) && !v.length ? 'none' : typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join('\n') + (tool === 'write_file' ? `\n\n${String(args.content).trimEnd()}` : '');
}

const LOOKS = new Set(['vm_create', 'screenshot', 'act', 'restore']);
const job = ({ id, name, key, quote }: (typeof SHOWN)[number]) => {
  const r = runs[id]!, [ask, ...rest] = r.request.split('\n\n'), script = rest.join('\n\n'), plain = r.answer.replaceAll('**', ''); if (!plain.includes(quote)) throw new Error(`site/agents.json: the answer of "${id}" does not have the words that the page shows`); if (!r.calls[key]) throw new Error(`site/agents.json: "${id}" has no step ${key}`);
  const on = (i: number) => (i === key ? ' data-on' : ''), pane = (c: Call, i: number) => { const pic = `assets/agents/${id}-${i}.webp`; return LOOKS.has(c.tool) && existsSync(`${root}site/${pic}`)
    ? `<div class="back"${on(i)}><img src="${pic}" width="960" height="640" alt="The screen of the machine after this step." loading="lazy" decoding="async"></div>`
    : `<pre class="back" tabindex="0"${on(i)}>${c.tool === 'exec' ? `<b>${esc(cut(String(c.args.command), 1200))}</b>\n\n` : ''}${esc(cut(back(c), 2600))}</pre>`; };
  return `<article class="job" id="demo-${id}" data-job="${id}"${id === 'gui' ? ' data-on' : ''} aria-label="${name}">
<div class="ask"><h3>The request</h3><p>${code(ask!)}</p>${script ? `<pre tabindex="0">${esc(script)}</pre>` : ''}</div>
<ol class="calls">${r.calls.map((c, i) => `<li><button type="button"${i === key ? ' aria-current="step"' : ''}><b>${c.tool}</b><span class="args">${esc(brief(c))}</span><span class="took">${c.error ? 'error' : took(c.ms)}</span></button></li>`).join('\n')}</ol>
<div class="seen">${r.calls.map(pane).join('\n')}</div>
<div class="tell"><h3>The answer</h3><p>${code(quote)}</p></div>
</article>`;
};

const keep = (v: number) => took(v).replace(' ', '&nbsp;');  // a number and its unit stay on one line
/** The two copies. Every number comes from the recording. */
function copies(): Record<string, string> {
  const c = runs.fork!.calls, seconds = (x: Call) => Number(/real\t0m ([\d.]+)s/.exec(String(x.result.stderr))?.[1]), forks = c.filter((x) => x.tool === 'vm_fork' && !x.error), slow = c.find((x) => x.tool === 'exec')!, snap = c.find((x) => x.tool === 'snapshot')!, tries = forks.map((f) => c.find((x) => x.tool === 'exec' && x.args.vm === f.result.vm)!), killed = c.find((x) => x.tool === 'vm_kill')!.args.vm, failed = c.filter((x) => x.error).length;
  const [a, b] = tries; if (forks.length !== 2 || killed !== forks[1]!.result.vm || !String(a!.args.command).includes('!seen[$0]++') || !String(b!.args.command).includes('sort -s -u') || tries.some((t) => !String(t.result.stdout).includes('SAME')) || failed !== 2 || !runs.fork!.answer.includes('The awk one-liner won.')) throw new Error('site/agents.json: the "fork" session does not fit the section #copies of site/index.html');
  return { slowTime: seconds(slow).toFixed(2), snapTime: keep(Number(snap.result.took_ms)), copyA: keep(forks[0]!.ms), copyB: keep(forks[1]!.ms), timeA: seconds(a!).toFixed(2), timeB: seconds(b!).toFixed(2) };
}

/** What the agent sent: a command as it is, or the arguments. */
const sent = ({ tool, args }: Call) => { const { command, content: _, vm, ...rest } = args, more = Object.keys(rest).length ? JSON.stringify(rest) : ''; return [vm && `[${String(vm)}]`, typeof command === 'string' ? `$ ${command}` : command ? JSON.stringify(command) : '', more].filter(Boolean).join(' ') || (tool === 'screenshot' ? '(the whole screen)' : '(no arguments)'); };
/** docs/agent-sessions.md: every call of every session. */
export function sessions(): string {
  const fence = (t: string) => `~~~~text\n${t.trimEnd()}\n~~~~`, NAMES: Record<string, string> = { fork: 'Compare two fixes', gui: 'Use a program', risk: 'Break Linux', sh: 'Test a script', bug: 'Keep a bug', audit: 'Vet an installer' };
  return `# Agent sessions, every call

Claude Code did these jobs with \`scuba mcp\`. It used no other tools for the work. The request, the calls, the answers and the times come straight from the recording. Long texts are cut, and each cut says so. \`tools/scripts/agent-record.ts\` writes this file.

${Object.entries(runs).map(([id, r]) => `## ${NAMES[id]}

**The request**

${fence(r.request)}

${r.calls.map((c, i) => `**${i + 1}. \`${c.tool}\`**, ${took(c.ms)}${c.error ? ', failed' : ''}

${fence(`${cut(sent(c), 1600)}\n\n${cut(c.error ? JSON.stringify(c.result) : back(c), 1600)}`)}`).join('\n\n')}

**The answer**

${r.answer.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')}`).join('\n\n')}
`;
}

export function story(): Record<string, string> {
  const named = GROUPS.flatMap(([, t]) => Object.keys(t)); if ([...named].sort().join() !== [...TOOLS].sort().join()) throw new Error(`The page lists ${named.join(', ')}. The server has ${TOOLS.join(', ')}.`); if (TOOLS.length !== 12) throw new Error('The page says "twelve tools"');
  return {
    tabs: SHOWN.map((s, i) => `<button type="button" data-tab="${s.id}" aria-pressed="${!i}">${s.name}</button>`).join(''), jobs: SHOWN.map(job).join('\n'),
    toolText: GROUPS.flatMap(([, t]) => Object.entries(t).map(([k, v]) => `- ${k}: ${v}`)).join('\n'),
    tools: GROUPS.map(([name, t]) => `<div><h3>${name}</h3><dl>${Object.entries(t).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>`).join('\n'), ...copies(),
  };
}
