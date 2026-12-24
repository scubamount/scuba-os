/**
 * Records a real agent, Claude Code, that does real jobs with `scuba mcp`. The website and docs/MCP.md show these sessions.
 *   node tools/scripts/agent-record.ts [fork gui risk sh bug audit]    records these jobs, then writes site/agents.json and docs/agent-sessions.md
 *   node tools/scripts/agent-record.ts --collect                   only writes site/agents.json and the pictures from build/agents
 * It needs `claude`, signed in, and `cwebp`. The agent gets no other tools and none of your own settings.
 * An agent does not do a job the same way twice. build-site.ts stops when a new recording does not fit the words on the page.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url)), dir = `${root}build/agents/`, me = fileURLToPath(import.meta.url);
const JOBS: Record<string, string> = {
  fork: `This script prints each line of a file once, in the order it first appears, and it is too slow:

#!/bin/sh
: > out.txt
while read -r l; do grep -qxF "$l" out.txt || echo "$l" >> out.txt; done < in.txt

Use scuba. Set it up in one shell machine with an in.txt of 3000 lines that has many repeats, time it, and take a snapshot. Then copy the machine twice from that snapshot and try a different faster way in each copy. Check that the output stays the same, time both, delete the slower copy, and tell me which way won.`,
  gui: 'Use scuba to start a desktop machine of 960 by 640. With only the mouse and the keyboard, open the text editor, write a shopping list of three things and save it as /root/list.txt. Then check with a command that the file is right.',
  risk: 'What stops working on Linux after rm -rf /usr? Try it in scuba in a desktop machine of 960 by 640, tell me what broke, then put the machine back and prove that it works again.',
  sh: `Does this script work on a system without bash? Check it in scuba.

#!/bin/sh
for i in {1..3}; do echo "file $i"; done`,
  bug: `Since a power cut, this backup script saves nothing. Use scuba: rebuild the broken machine, take a snapshot of it, and fix the script in a copy. The fixed script must still stop a second backup while one is running. At the end, show that the first machine still fails.

#!/bin/sh
# /work/backup.sh saves three notes. The power cut left a backup.lock with 4321 in it.
cd /work
if [ -e backup.lock ]; then echo "Another backup is running."; exit 1; fi
echo $$ > backup.lock
mkdir -p backup && cp -r notes/. backup/
rm backup.lock
echo "Saved $(ls backup | wc -l) files."`,
  audit: `I found this install script. Before I run it on my computer, run it in scuba and tell me every file it makes, changes or deletes.

#!/bin/sh
set -e
mkdir -p "$HOME/.local/bin"
printf '#!/bin/sh\\necho hello\\n' > "$HOME/.local/bin/hello"
chmod +x "$HOME/.local/bin/hello"
echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.profile"
echo '127.0.0.1 updates.example.com' >> /etc/hosts
rm -f /var/log/messages`,
};
type Message = { id?: number | string; method?: string; params?: { name: string; arguments?: Record<string, unknown> }; result?: { isError?: boolean; structuredContent?: Record<string, unknown>; content?: Array<{ type: string; text?: string; data?: string }>; tools?: unknown[] }; error?: unknown };
type Call = { tool: string; args: Record<string, unknown>; ms: number; error?: true; result: unknown };

/** Sits between the agent and the server. Notes each call, its answer and its time, and asks for a picture of the screen after it. */
function between(name: string): void {
  const p = spawn(`${root}native/target/release/scuba`, ['mcp', '--dist', `${root}dist`], { stdio: ['pipe', 'pipe', 'inherit'] }), open = new Map<unknown, { t: number; name: string; arguments?: Record<string, unknown> }>(), mine = new Map<unknown, (m: Message) => void>(), calls: Call[] = [], modes: Record<string, unknown> = {};
  createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l) as Message; if (m.method === 'tools/call') open.set(m.id, { t: performance.now(), ...m.params! }); p.stdin.write(`${l}\n`); }).on('close', () => p.stdin.end());
  createInterface({ input: p.stdout }).on('line', async (l) => {
    const m = JSON.parse(l) as Message, own = mine.get(m.id); if (own) { mine.delete(m.id); own(m); return; }
    const c = open.get(m.id);
    if (c) {
      const args = c.arguments ?? {}, result = m.result?.structuredContent ?? m.error ?? null, vm = String((result as { vm?: string } | null)?.vm ?? args.vm ?? 'vm-1'), i = calls.push({ tool: c.name, args, ms: Math.round((performance.now() - c.t) * 10) / 10, ...(m.result?.isError || m.error ? { error: true as const } : {}), result }) - 1;
      if (c.name === 'vm_create') modes[vm] = args.mode ?? 'desktop';
      if (modes[vm] === 'desktop' && c.name !== 'vm_kill' && c.name !== 'vm_list') { const id = `picture-${i}`, r = await new Promise<Message>((ok) => { mine.set(id, ok); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'screenshot', arguments: { vm } } })}\n`); }), png = r.result?.content?.find((x) => x.type === 'image'); if (png) writeFileSync(`${dir}${name}-${i}.png`, Buffer.from(png.data!, 'base64')); }
      writeFileSync(`${dir}${name}.json`, JSON.stringify(calls));
    }
    process.stdout.write(`${l}\n`);
  });
  p.on('exit', (c) => process.exit(c ?? 0));
}

async function record(name: string): Promise<void> {
  const cwd = `${dir}empty`; mkdirSync(cwd, { recursive: true });
  const servers = JSON.stringify({ mcpServers: { scuba: { command: process.execPath, args: [me, '--between', name] } } }), p = spawn('claude', ['-p', '--mcp-config', servers, '--strict-mcp-config', '--setting-sources', 'project', '--allowedTools', 'mcp__scuba', '--output-format', 'json'], { cwd, stdio: ['pipe', 'pipe', 'inherit'] });
  p.stdin.end(JOBS[name]); let out = ''; p.stdout.on('data', (b: Buffer) => { out += b; }); const code = await new Promise((ok) => p.on('exit', ok)); if (code !== 0) throw new Error(`${name}: claude stopped with ${String(code)}`); writeFileSync(`${dir}${name}.txt`, (JSON.parse(out) as { result: string }).result);
}

async function collect(): Promise<void> {
  const runs = Object.fromEntries(Object.entries(JOBS).map(([name, request]) => [name, { request, calls: JSON.parse(readFileSync(`${dir}${name}.json`, 'utf8')) as Call[], answer: readFileSync(`${dir}${name}.txt`, 'utf8').trim() }]));
  writeFileSync(`${root}site/agents.json`, `${JSON.stringify({ about: 'Real sessions of Claude Code with scuba mcp, made by tools/scripts/agent-record.ts. Each call has its real answer. ms is the time from the call to the answer.', runs }, null, 1)}\n`);
  mkdirSync(`${root}site/assets/agents`, { recursive: true }); const LOOKS = new Set(['vm_create', 'screenshot', 'act', 'restore']);
  for (const [name, r] of Object.entries(runs)) r.calls.forEach((c, i) => { const png = `${dir}${name}-${i}.png`; if (LOOKS.has(c.tool) && existsSync(png)) execFileSync('cwebp', ['-quiet', '-lossless', '-z', '9', png, '-o', `${root}site/assets/agents/${name}-${i}.webp`]); });
  writeFileSync(`${root}docs/agent-sessions.md`, (await import('./agent-story.ts')).sessions());
  for (const [name, r] of Object.entries(runs)) console.log(name.padEnd(6), r.calls.map((c) => `${c.tool}${c.error ? '!' : ''} ${c.ms}`).join(', '));
}

const [first, second] = process.argv.slice(2); mkdirSync(dir, { recursive: true });
if (first === '--between') between(second!);
else { if (first !== '--collect') { const names = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(JOBS); for (const n of names) if (!JOBS[n]) throw new Error(`No job ${n}`); await Promise.all(names.map(record)); } await collect(); }
