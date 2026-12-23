/**
 * One small job with fixed rules, for climb.ts and score.ts: print each line of a file once, in the order it first appears.
 * The rules stay outside the machines. A script sees only an input file, and its answer is compared here, so it cannot read or change what it is judged by.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const fixtures = `${root}tests/fixtures/once/`;
export interface Case { name: string; input: string; output: string }
/** The script to beat. It reads in.txt and writes out.txt in its working folder. */
export const SLOW = readFileSync(`${fixtures}slow.sh`, 'utf8');
/** `during`: small files for each test. `last`: more of them, for one test at the end. */
export const CASES = JSON.parse(readFileSync(`${fixtures}cases.json`, 'utf8')) as { during: Case[]; last: Case[] };
export const sha = (t: string) => createHash('sha256').update(t).digest('hex');

let seed = 42; const lines = Array.from({ length: 3000 }, () => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return `line ${(seed >>> 16) % 400} of the word list`; });
/** The file for the times: 3,000 lines, 400 different ones, always the same. */
export const WORK: Case = { name: 'the 3,000 lines', input: `${lines.join('\n')}\n`, output: `${[...new Set(lines)].join('\n')}\n` };
export const RULES = { workload: { lines: lines.length, different: new Set(lines).size, sha256: sha(WORK.input) }, during: { files: CASES.during.map((c) => c.name), sha256: sha(JSON.stringify(CASES.during)) }, last: { files: CASES.last.map((c) => c.name), sha256: sha(JSON.stringify(CASES.last)) }, faster: 'Its slowest measurement must beat the fastest measurement of the best script.', start: 'Before each run the machine goes back to a snapshot, so nothing stays from an earlier run.' };

export type Call = <T = Record<string, unknown>>(tool: string, args?: Record<string, unknown>) => Promise<T>;
type Reply = { result?: { structuredContent?: unknown; isError?: boolean; content?: unknown }; error?: unknown };
/** The scuba program as an MCP server. */
export async function connect(...more: string[]): Promise<{ call: Call; send: (method: string, params?: unknown) => Promise<Reply>; stop: () => void }> {
  const p = spawn(process.env.SCUBA_BIN ?? `${root}native/target/release/scuba`, ['mcp', '--dist', `${root}dist`, ...more], { stdio: ['pipe', 'pipe', 'inherit'] }), wait = new Map<number, (r: Reply) => void>(); let id = 0;
  createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l) as Reply & { id: number }; wait.get(m.id)?.(m); wait.delete(m.id); });
  const send = (method: string, params: unknown = {}) => new Promise<Reply>((ok) => { wait.set(++id, ok); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  const call: Call = async <T>(tool: string, args = {}) => { const r = await send('tools/call', { name: tool, arguments: args }); if (r.error || r.result?.isError) throw new Error(`${tool}: ${JSON.stringify(r.error ?? r.result?.structuredContent ?? r.result?.content)}`); return r.result!.structuredContent as T; };
  await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'experiments', version: '1' } }); p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  return { call, send, stop: () => p.stdin.end() };
}

/** A script that takes longer than this for one run is out. */
export const LIMIT = 30_000;
const put = (call: Call, vm: string, path: string, content: string) => call('write_file', { vm, path: `/work/${path}`, content });
/** Puts a script into an empty folder of a machine, and keeps that moment. */
async function ready(call: Call, vm: string, script: string): Promise<string> { await call('exec', { vm, command: 'rm -rf /work; mkdir /work' }); await put(call, vm, 'try.sh', script); return (await call<{ snapshot: string }>('snapshot', { vm })).snapshot; }
/** One run on one file. The machine first goes back to that moment, so nothing stays from an earlier run: no file, no program, no changed tool. A script cannot tell a test from a timed run. */
async function run(call: Call, vm: string, snapshot: string, c: Case): Promise<{ ms: number; wrong?: string }> {
  await call('restore', { vm, snapshot }); await put(call, vm, 'in.txt', c.input); const t = performance.now(), r = await call<{ timed_out?: boolean }>('exec', { vm, cwd: '/work', command: 'sh try.sh', timeout_ms: LIMIT }), ms = performance.now() - t;
  if (r.timed_out) return { ms, wrong: `Too slow on ${c.name}: stopped after ${LIMIT / 1000} seconds.` };
  const out = await call<{ content: string }>('read_file', { vm, path: '/work/out.txt' }).catch(() => undefined); return out?.content === c.output ? { ms } : { ms, wrong: `${out ? 'Wrong' : 'No answer'} on ${c.name}.` };
}
/** Runs a script on each file. Gives the reason when an answer is wrong, and nothing when all are right. */
export async function judge(call: Call, vm: string, script: string, cases: Case[]): Promise<string | undefined> {
  const start = await ready(call, vm, script); for (const c of cases) { const { wrong } = await run(call, vm, start, c); if (wrong) return wrong; } await call('restore', { vm, snapshot: start }); return undefined;
}
/** Milliseconds for one run on the 3,000 lines, from fast to slow. A measurement of a quick script is the mean of several runs, and each answer is checked. */
export async function clock(call: Call, vm: string, script: string): Promise<number[]> {
  const start = await ready(call, vm, script), timed = async (runs: number) => { let ms = 0; for (let i = runs; i--;) { const r = await run(call, vm, start, WORK); if (r.wrong) throw new Error(r.wrong); ms += r.ms; } return ms / runs; };
  const first = await timed(1), runs = Math.max(1, Math.ceil(300 / first)), all = runs > 1 ? [] : [first]; while (all.length < (first > 2000 ? 3 : 5)) all.push(await timed(runs));
  await call('restore', { vm, snapshot: start }); return all.map((v) => Math.round(v * 10) / 10).sort((a, b) => a - b);
}
/** How a Mac got its power: on battery it can be slower, and the record says so. */
export function power(): string { try { const read = (...a: string[]) => execFileSync('pmset', a, { encoding: 'utf8' }); return [read('-g', 'batt').includes('AC Power') ? '' : 'on battery', /powermode\s+1/.test(read('-g')) ? 'in low power mode' : ''].filter(Boolean).join(', '); } catch { return ''; } }
export const middle = (l: number[]) => l[l.length >> 1]!;
export const faster = (a: number[], b: number[]) => a.at(-1)! < b[0]!;
