/**
 * Gives different agents the same job from the same moment, and scores what they leave behind. The website and docs/experiments.md show one run.
 *   node tools/scripts/score.ts [--tries 5] [--models haiku,sonnet,opus] [--usd 0.5] [--minutes 5] [--out site/score.json]
 * One machine gets the files. Each try is a copy of its snapshot, and the agent reaches only that copy. All tries run at the same moment, so every agent has the same computer under it.
 * A run in which the computer slept or changed its power is not a comparison, and this script refuses it. The rules of once.ts judge the script after the agent has ended, in a new machine, so nothing else that the agent left can help it. No agent sees the rules.
 * It needs the scuba program, dist/ and `claude`, signed in. --usd and --minutes are the limits for one try.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, connect as dial, type AddressInfo } from 'node:net';
import { cpus } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CASES, clock, connect, judge, middle, power, root, RULES, sha, SLOW, WORK } from './once.ts';

const me = fileURLToPath(import.meta.url), TOOLS = ['exec', 'write_file', 'read_file', 'list_files'], TIMES = 20;
if (process.argv[2] === '--door') { const s = dial(Number(process.argv[3]), '127.0.0.1'); process.stdin.pipe(s); s.pipe(process.stdout); s.on('close', () => process.exit(0)); } else await main();

export interface Attempt { passed: boolean; why: string; seconds: number; calls: number; usd: number; ms: number; script: string; sha256: string }
async function main(): Promise<void> {
  const { values: o } = parseArgs({ options: { tries: { type: 'string', default: '5' }, models: { type: 'string', default: 'haiku,sonnet,opus' }, usd: { type: 'string', default: '0.5' }, minutes: { type: 'string', default: '5' }, out: { type: 'string', default: 'site/score.json' } } }), tries = Number(o.tries);
  const JOB = `In your scuba machine, /work/slow.sh reads in.txt and writes out.txt in its working folder. It is too slow. Write /work/fast.sh: it must write exactly the same out.txt as slow.sh does, for any text file that ends with a newline, and be at least ${TIMES} times faster on /work/in.txt. Try it in the machine before you finish. The machine has only BusyBox. Your tools always reach your own machine, so leave out "vm".`;
  const { call, send, stop } = await connect('--max-vms', String(3 + tries * o.models.split(',').length)), base = String((await call<{ vm: string }>('vm_create', { mode: 'shell' })).vm), wrong = await judge(call, base, SLOW, [WORK, ...CASES.during, ...CASES.last]); if (wrong) throw new Error(`The rules do not fit the slow script. ${wrong}`);
  await call('exec', { vm: base, command: 'rm -rf /work; mkdir /work' }); await call('write_file', { vm: base, path: '/work/slow.sh', content: SLOW, mode: '755' }); await call('write_file', { vm: base, path: '/work/in.txt', content: WORK.input }); const { snapshot } = await call<{ snapshot: string }>('snapshot', { vm: base });

  /** One try: a copy of the snapshot, a door to it, an agent, and then the rules. */
  const attempt = async (model: string): Promise<Attempt & { id: string }> => {
    const { vm } = await call<{ vm: string }>('vm_fork', { vm: base, snapshot }); let calls = 0;
    const door = createServer((s) => { createInterface({ input: s }).on('line', async (l) => {
      const m = JSON.parse(l) as { id?: number; method: string; params?: { name: string; arguments?: Record<string, unknown> } }; if (m.id === undefined) return; if (m.method === 'tools/call') { calls++; m.params = { name: TOOLS.includes(m.params!.name) ? m.params!.name : 'none', arguments: { ...m.params!.arguments, vm } }; }
      const r = await send(m.method, m.params) as { result?: { tools?: Array<{ name: string }> } }; if (r.result?.tools) r.result.tools = r.result.tools.filter((t) => TOOLS.includes(t.name)); s.write(`${JSON.stringify({ ...r, id: m.id })}\n`);
    }); s.on('error', () => {}); }); await new Promise<void>((ok) => door.listen(0, '127.0.0.1', ok));
    const cwd = `${root}build/agents/empty`; mkdirSync(cwd, { recursive: true }); const servers = JSON.stringify({ mcpServers: { scuba: { command: process.execPath, args: [me, '--door', String((door.address() as AddressInfo).port)] } } }), t = performance.now();
    const p = spawn('claude', ['-p', '--model', model, '--mcp-config', servers, '--strict-mcp-config', '--setting-sources', 'project', '--tools', '', '--allowedTools', 'mcp__scuba', '--no-session-persistence', '--max-budget-usd', o.usd, '--output-format', 'json'], { cwd, stdio: ['pipe', 'pipe', 'inherit'] }), clockOut = setTimeout(() => p.kill(), Number(o.minutes) * 60_000);
    let out = ''; p.stdout.on('data', (b: Buffer) => { out += b; }); p.stdin.end(JOB); await new Promise((ok) => p.on('exit', ok)); clearTimeout(clockOut); door.close(); const seconds = Math.round((performance.now() - t) / 100) / 10, r = (() => { try { return JSON.parse(out) as { total_cost_usd: number; modelUsage: Record<string, unknown> }; } catch { return { total_cost_usd: 0, modelUsage: {} }; } })();
    const script = await call<{ content: string }>('read_file', { vm, path: '/work/fast.sh' }).then((f) => f.content, () => ''); return { id: Object.keys(r.modelUsage)[0] ?? model, vm, passed: false, why: script ? '' : 'It left no fast.sh.', seconds, calls, usd: Math.round(r.total_cost_usd * 1e4) / 1e4, ms: 0, script, sha256: sha(script) } as Attempt & { id: string; vm: string };
  };
  const agents: Array<{ id: string; tries: Attempt[] }> = [], source = power(); let slept = 0, beat = Date.now(); const heart = setInterval(() => { slept = Math.max(slept, Date.now() - beat); beat = Date.now(); }, 1000), all = await Promise.all(o.models.split(',').map((model) => Promise.all(Array.from({ length: tries }, () => attempt(model))))) as Array<Array<Attempt & { id: string; vm: string }>>;
  const same = () => { if (slept > 20_000 || power() !== source) throw new Error('The computer slept or changed its power during the run. Run it again.'); }; clearInterval(heart); same(); const fresh = String((await call<{ vm: string }>('vm_create', { mode: 'shell' })).vm); await call('exec', { vm: fresh, command: 'mkdir -p /work' }); const slow = middle(await clock(call, fresh, SLOW));
  for (const [i, model] of o.models.split(',').entries()) {
    const done = all[i]!;
    for (const a of done) { await call('vm_kill', { vm: a.vm }); if (a.script) { const { vm } = await call<{ vm: string }>('vm_create', { mode: 'shell' }); a.why = await judge(call, vm, a.script, [WORK, ...CASES.during, ...CASES.last]).catch((e: Error) => e.message.slice(0, 120)) ?? ''; if (!a.why) { a.ms = middle(await clock(call, vm, a.script)); if (slow / a.ms < TIMES) a.why = `Right, but only ${Math.floor(slow / a.ms)} times faster.`; } await call('vm_kill', { vm }); } a.passed = !a.why; }
    agents.push({ id: done.find((a) => a.id !== model)?.id ?? model, tries: done.map(({ id: _, vm: __, ...a }) => a) }); console.log(`${agents.at(-1)!.id}: ${done.filter((a) => a.passed).length} of ${tries}, ${done.map((a) => `${a.passed ? `${a.ms} ms` : a.why} (${a.seconds} s, ${a.calls} calls, $${a.usd})`).join(' | ')}`);
  }
  same(); stop(); const git = (...a: string[]) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
  writeFileSync(o.out.startsWith('/') ? o.out : `${root}${o.out}`, `${JSON.stringify({ about: 'One run of tools/scripts/score.ts: the same job, from the same snapshot, for each agent. Each number is from that run.', made: { scuba: execFileSync(`${root}native/target/release/scuba`, ['--version'], { encoding: 'utf8' }).trim(), commit: git('rev-parse', 'HEAD'), agent: `Claude Code ${execFileSync('claude', ['--version'], { encoding: 'utf8' }).split(' ')[0]}`, computer: cpus()[0]!.model, power: power() }, job: JOB, rules: RULES, limits: { usd: Number(o.usd), minutes: Number(o.minutes), network: 'none' }, slowMs: slow, times: TIMES, agents }, null, 1)}\n`);
}
