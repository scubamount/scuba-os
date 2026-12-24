/** Turns the recorded sessions in site/agents.json into the agent parts of the website. It stops when the words on the page do not fit the recordings. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
export interface Call { tool: string; args: Record<string, unknown>; ms: number; error?: true; result: Record<string, unknown> }
export interface Run { request: string; calls: Call[]; answer: string }
export const runs = (JSON.parse(readFileSync(`${root}site/agents.json`, 'utf8')) as { runs: Record<string, Run> }).runs;
/** The tools that the server really has, in its own order. */
export const TOOLS = [...readFileSync(`${root}native/src/mcp.rs`, 'utf8').matchAll(/^\s*tool\("(\w+)"/gm)].map((m) => m[1]!);

/** One step on the page: a call of the recording, and what it does, in words for people who do not read code. A step shows a picture of the screen, or some lines of the text that the agent got back. `run` is a part of its command, `lines` are parts of the answer, and `key` is what the reader should see in them. All of them are word for word in the recording, or the build stops. A step without any of them leaves what was there before. `look` takes the picture of another call, and `more` counts the lines with the same key that are not shown. */
interface Step { call: number; say: string; look?: number; run?: string; lines?: string[]; key?: string | RegExp; more?: true }
/** The sessions on the page. `key` is the part of the request that matters, `quote` are parts of the agent's answer. Beside the answer stands what it is about: `bad` are lines of the script, and `turn` are lines of two calls, before and after. */
const SHOWN: Array<{ id: string; name: string; key: string; bad?: string[]; turn?: Array<[string, number, string[]]>; quote: string[]; steps: Step[] }> = [
  { id: 'risk', name: 'Break Linux', key: 'What stops working on Linux after rm -rf /usr?', quote: ['Most commands.', 'Every graphical program.', 'I restored the snapshot I took just before the delete.'], steps: [
    { call: 0, say: 'Starts a computer' }, { call: 4, say: 'Saves this moment', look: 3 }, { call: 5, say: 'Deletes the folder with most programs', run: 'rm -rf /usr', lines: ['ls: /usr: No such file or directory'], key: 'No such file or directory' },
    { call: 7, say: 'Tries 16 commands. 13 are gone', lines: ['sha256sum: not found', 'awk: not found', 'find: not found', 'head: not found', 'env: not found', 'which: not found', 'free: not found', 'vi: not found'], key: 'not found', more: true },
    { call: 8, say: 'Clicks the file manager. Nothing opens' }, { call: 9, say: 'Goes back to the saved moment' }, { call: 11, say: 'Everything works again' }] },
  { id: 'audit', name: 'Check an installer', key: 'tell me every file it makes, changes or deletes', bad: ["echo '127.0.0.1 updates.example.com' >> /etc/hosts", 'rm -f /var/log/messages'], quote: ['an installer for a "hello" command has no reason to change `/etc/hosts` or delete a system log.'], steps: [
    { call: 5, say: 'Starts a computer to throw away' }, { call: 6, say: 'Puts the installer in' }, { call: 8, say: 'Lists all files, runs it, lists them again', run: './scan.sh > b1.txt; sh ./install.sh; echo "exit=$?"; ./scan.sh > a1.txt; diff b1.txt a1.txt', lines: ['+/root/.local/bin/hello|regular file|755|21|', '+/root/.profile|regular file|644|54|', '+/etc/hosts|regular file|644|64|', '-/var/log/messages|regular file|644|15|'] }, { call: 9, say: 'Throws the computer away' }] },
  { id: 'gui', name: 'Use a program', key: 'With only the mouse and the keyboard', quote: ['The shopping list is saved as `/root/list.txt`, and a command shows the file is right.'], steps: [
    { call: 0, say: 'Starts a desktop' }, { call: 2, say: 'Opens the text editor with a click' }, { call: 3, say: 'Types milk, bread and eggs' }, { call: 4, say: 'Saves the file' }, { call: 5, say: 'Checks the file with a command', lines: ['Milk', 'Bread', 'Eggs'] }] },
  { id: 'bug', name: 'Keep a bug', key: 'this backup script saves nothing', quote: ['The fixed script works on a copy, and the first machine still fails.'], steps: [
    { call: 2, say: 'Builds the broken computer. It fails too', run: './backup.sh; echo "exit=$?"', lines: ['Another backup is running.', 'exit=1'], key: 'Another backup is running.' }, { call: 3, say: 'Saves it, broken as it is' }, { call: 4, say: 'Makes a copy' }, { call: 5, say: 'Fixes the script in the copy' }, { call: 6, say: 'The copy saves the files again', run: './backup.sh; echo "exit=$?"', lines: ['Removing stale lock (PID 4321 is not running).', 'Saved 3 files.', 'exit=0'], key: 'Saved 3 files.' }, { call: 7, say: 'The first computer still has the bug', run: './backup.sh; echo "exit=$?"', lines: ['Another backup is running.', 'exit=1'], key: 'Another backup is running.' }] },
  { id: 'sh', name: 'Test a script', key: 'Does this script work on a system without bash?', turn: [['Before', 2, ['file {1..3}']], ['After', 3, ['file 1', 'file 2', 'file 3']]], quote: ["No, it doesn't work. It runs without an error, but the output is wrong."], steps: [
    { call: 0, say: 'Starts a computer without bash' }, { call: 2, say: 'Runs the script. The output is wrong', run: '/root/test.sh; echo "exit=$?"', lines: ['no bash', 'file {1..3}', 'exit=0'], key: 'file {1..3}' }, { call: 3, say: 'Writes one that works', run: '/root/fixed.sh; echo "exit=$?"', lines: ['file 1', 'file 2', 'file 3', 'exit=0'], key: /file \d/ }, { call: 4, say: 'Throws the computer away' }] },
];
const GROUPS: Array<[string, Record<string, string>]> = [
  ['Make', { vm_create: 'Start a desktop, or only a shell. Its clock can skip all waiting.', vm_list: 'See each computer and its snapshots.', vm_kill: 'Delete a computer, even one that hangs.' }],
  ['Run', { exec: 'Run a command. Get its exit code, output and errors.', write_file: 'Put a file in.', read_file: 'Get a file out.', list_files: 'List a folder.' }],
  ['See and act', { screenshot: 'Get a picture, and the place of each window.', act: 'Click, type, drag and scroll, then look again.' }],
  ['Go back', { snapshot: 'Save memory, programs and disk.', restore: 'Put all of it back.', vm_fork: 'Start a second computer from the same moment.' }],
];

const esc = (t: string) => t.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'), cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}\n(cut here)` : t);
export const took = (v: number) => (v < 10 ? `${v.toFixed(1)} ms` : v < 10_000 ? `${Math.round(v).toLocaleString('en-US')} ms` : `${(v / 1000).toFixed(1)} s`);
/** What the agent got back, as text. */
export function back({ tool, args, result }: Call): string {
  if (tool === 'exec') { const r = result as { stdout: string; stderr: string; exit_code: number }; return `${[r.stdout, r.stderr].map((t) => t.trimEnd()).filter(Boolean).join('\n') || '(no output)'}\nexit code ${r.exit_code}`; }
  return Object.entries(result).filter(([k]) => !(tool === 'vm_create' && k === 'state')).map(([k, v]) => `${k}: ${Array.isArray(v) && !v.length ? 'none' : typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join('\n') + (tool === 'write_file' ? `\n\n${String(args.content).trimEnd()}` : '');
}

const LOOKS = new Set(['vm_create', 'screenshot', 'act', 'restore']);
/** What must be word for word in the recording. */
const real = (whole: string, piece: string, id: string): string => { if (!whole.includes(piece)) throw new Error(`site/agents.json: "${id}" does not have the words that the page shows: ${piece}`); return piece; };
const marked = (t: string, key?: string | RegExp) => (key ? esc(t).replace(typeof key === 'string' ? esc(key) : key, '<mark>$&</mark>') : esc(t));
const job = ({ id, name, key, bad, turn, quote, steps }: (typeof SHOWN)[number], n: number) => {
  const r = runs[id]!, [ask, ...rest] = r.request.split('\n\n'), script = rest.join('\n\n'), whole = r.answer.replaceAll('**', ''), words = quote.map((q) => real(whole, q, id)).join(' ').replace(/^./, (c) => c.toUpperCase()); real(ask!, key, id); for (const b of bad ?? []) real(script, b, id); if (id === 'risk') { const out = String(r.calls[7]!.result.stdout).trim().split('\n'); if (out.length !== 16 || out.filter((l) => l.includes('FAIL')).length !== 13) throw new Error('site/agents.json: "risk" has other numbers than the page says'); }
  const code = (hot: string[] = []) => `<pre class="back text" data-from="${hot.length ? steps.length + 1 : 0}"><code>${hot.length ? script.trimEnd().split('\n').map((l) => (hot.includes(l) ? `<mark>${esc(l)}</mark>\n` : `<b>${esc(l)}\n</b>`)).join('').trimEnd() : esc(script)}</code></pre>`;  // a small window has room for the hot lines only
  const both = turn?.map(([label, call, lines]) => `<i>${label}</i>\n${lines.map((l) => (label === 'Before' ? marked(real(String(r.calls[call]!.result.stdout), l, id), l) : esc(real(String(r.calls[call]!.result.stdout), l, id)))).join('\n')}`).join('\n\n');
  const panes = steps.map((s, i) => { const c = r.calls[s.call]; if (!c || c.error) throw new Error(`site/agents.json: "${id}" has no call ${s.call}`); const pic = `assets/agents/${id}-${s.look ?? s.call}.webp`;
    if (s.lines) { const out = `${String(c.result.stdout)}\n${String(c.result.stderr)}`; return `<pre class="back text${s.lines.length < 6 && s.lines.every((l) => l.length < 24) ? ' big' : ''}" data-from="${i + 1}"><code>${s.run ? `<b>$ ${esc(real(String(c.args.command), s.run, id))}</b>\n` : ''}${s.lines.map((l) => { real(out, l, id); const [path, ...more] = l.split('|'); return more.length ? `<mark>${esc(path!)}</mark><i>|${esc(more.join('|'))}</i>` : marked(l, s.key); }).join('\n')}${s.more ? `\n<i>... and ${out.split('\n').filter((l) => l.includes(String(s.key))).length - s.lines.length} more</i>` : ''}</code></pre>`; }
    return (s.look !== undefined || LOOKS.has(c.tool)) && existsSync(`${root}site/${pic}`) ? `<div class="back" data-from="${i + 1}"><img src="${pic}" width="960" height="640" alt="The screen of the computer after this step." loading="lazy" decoding="async"></div>` : ''; });
  return `<article class="job" id="demo-${id}" data-job="${id}"${n ? '' : ' data-on'} aria-label="${name}">
<div class="ask"><h3>You ask</h3><p>${esc(ask!).replace(esc(key), `<mark>${esc(key)}</mark>`)}</p></div>
<ol class="calls">${steps.map((s, i) => { const c = r.calls[s.call]!; return `<li><button type="button" data-beat="${i + 1}"><b>${esc(s.say)}</b><span class="took">${took(c.ms)} <code>${c.tool}</code></span></button></li>`; }).join('\n')}</ol>
<div class="seen">${script ? code() : ''}${panes.join('\n')}${bad ? code(bad) : ''}${both ? `<pre class="back text big" data-from="${steps.length + 1}"><code>${both}</code></pre>` : ''}</div>
<div class="tell"><h3>Claude answers</h3><p>${esc(words).replace(/`([^`]+)`/g, '<code>$1</code>')}</p></div>
</article>`;
};

const keep = (v: number) => took(v).replace(' ', '&nbsp;');  // a number and its unit stay on one line
/** The two copies. Every number comes from the recording. */
function copies(): Record<string, string> {
  const c = runs.fork!.calls, seconds = (x: Call) => Number(/real\t0m ([\d.]+)s/.exec(String(x.result.stderr))?.[1]), forks = c.filter((x) => x.tool === 'vm_fork' && !x.error), slow = c.find((x) => x.tool === 'exec')!, snap = c.find((x) => x.tool === 'snapshot')!, tries = forks.map((f) => c.find((x) => x.tool === 'exec' && x.args.vm === f.result.vm)!), killed = c.find((x) => x.tool === 'vm_kill')!.args.vm, failed = c.filter((x) => x.error).length;
  const [a, b] = tries; if (forks.length !== 2 || killed !== forks[1]!.result.vm || !String(a!.args.command).includes('!seen[$0]++') || !String(b!.args.command).includes('sort -s -u') || tries.some((t) => !String(t.result.stdout).includes('SAME')) || failed !== 2 || !runs.fork!.answer.includes('The awk one-liner won.')) throw new Error('site/agents.json: the "fork" session does not fit the section #copies of site/index.html');
  if (Math.abs(seconds(slow) - 7.4) > 0.25 || !snap) throw new Error('site/agents.json: in the "fork" session the slow script has another time than the climb'); return { slowHere: seconds(slow).toFixed(1), copyA: keep(forks[0]!.ms), copyB: keep(forks[1]!.ms), timeA: seconds(a!).toFixed(2), timeB: seconds(b!).toFixed(2) };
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
    tabs: SHOWN.map((s, i) => `<button type="button" data-tab="${s.id}" aria-pressed="${!i}"><span>${s.name}</span></button>`).join(''), jobs: SHOWN.map(job).join('\n'),
    toolText: GROUPS.flatMap(([, t]) => Object.entries(t).map(([k, v]) => `- ${k}: ${v}`)).join('\n'),
    tools: GROUPS.map(([name, t]) => `<div><h3><mark>${name}</mark></h3><dl>${Object.entries(t).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>`).join('\n'), ...copies(),
  };
}
