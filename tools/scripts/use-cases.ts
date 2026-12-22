/**
 * Does the jobs that the website lists and that no recorded session shows, and writes their times to site/uses.json.
 * Each time is the middle of three. It needs the scuba program, dist/ and Go. Usage: node tools/scripts/use-cases.ts
 */
import { execFile, execFileSync, spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { launch } from '../../web/src/node.ts';

const root = fileURLToPath(new URL('../../', import.meta.url)), scuba = `${root}native/target/release/scuba`, dist = ['--dist', `${root}dist`], run = promisify(execFile);
const middle = async (f: () => Promise<number>) => { const l = [await f(), await f(), await f()].sort((a, b) => a - b); return Math.round(l[1]!); };
const check = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };

// Ten machines at the same time, each new and empty.
const ten = await middle(async () => { const t = performance.now(), l = await Promise.all(Array.from({ length: 10 }, () => run(scuba, ['run', ...dist, 'sh', '-c', 'ls -A /root | wc -l; echo mine > /root/file']))); check(l.every((r) => r.stdout === '0\n'), 'a machine was not empty'); return performance.now() - t; });

// A program built for RISC-V on this computer, tested in a new machine.
const dir = `${root}build/uses/`; mkdirSync(dir, { recursive: true });
writeFileSync(`${dir}main.go`, 'package main\n\nimport (\n\t"fmt"\n\t"runtime"\n)\n\nfunc main() { fmt.Println("hello from", runtime.GOOS, runtime.GOARCH) }\n');
execFileSync('go', ['build', '-ldflags=-s -w', '-o', `${dir}hello`, `${dir}main.go`], { env: { ...process.env, CGO_ENABLED: '0', GOOS: 'linux', GOARCH: 'riscv64' } });
const riscv = await middle(async () => { const t = performance.now(), r = await run(scuba, ['run', ...dist, '--put', `${dir}hello:/tmp/hello`, '/tmp/hello']); check(r.stdout === 'hello from linux riscv64\n', r.stdout); return performance.now() - t; });

// One hundred trials. Each one changes the machine, and the next one begins from the same snapshot.
const TRIALS = 100, p = spawn(scuba, ['mcp', ...dist], { stdio: ['pipe', 'pipe', 'inherit'] }), wait = new Map<number, (v: { structuredContent: Record<string, unknown>; isError?: boolean }) => void>(); let id = 0;
createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l) as { id: number; result: never }; wait.get(m.id)?.(m.result); });
const send = (method: string, params: unknown) => new Promise<{ structuredContent: Record<string, unknown>; isError?: boolean }>((ok) => { wait.set(++id, ok); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
const call = async (name: string, args: Record<string, unknown> = {}) => { const r = await send('tools/call', { name, arguments: args }); check(!r.isError, JSON.stringify(r)); return r.structuredContent; };
await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'use-cases', version: '1' } }); p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
await call('vm_create', { mode: 'shell' }); await call('exec', { command: 'mkdir /work; cd /work; seq 1 200 > data; echo ready > state' }); const snap = await call('snapshot'), starts = new Set<unknown>();
const trials = await middle(async () => { const t = performance.now(); for (let i = 0; i < TRIALS; i++) { starts.add((await call('exec', { command: `cd /work; cat state; ls | wc -l; md5sum data; echo ${i} > trace; echo dirty > state; echo ${i} >> data` })).stdout); await call('restore', { snapshot: snap.snapshot }); } return performance.now() - t; });
p.stdin.end(); check(starts.size === 1, 'the trials did not all begin from the same state');

// A job that sleeps for an hour, with a clock that skips idle time.
const hour = await middle(async () => { const vm = await launch({ mode: 'shell', clock: 'virtual' }), t = performance.now(), r = await vm.exec('a=$(date +%s); sleep 3600; b=$(date +%s); echo $((b-a))', { timeoutMs: 8_000_000 }), ms = performance.now() - t; vm.kill(); check(r.stdout === '3600\n', `the hour was ${r.stdout} seconds`); return ms; });

const out = { about: 'Made by tools/scripts/use-cases.ts on an Apple M4 Pro. Milliseconds, middle of three.', ten, riscv, trials, trialCount: TRIALS, hour };
writeFileSync(`${root}site/uses.json`, `${JSON.stringify(out, null, 1)}\n`); console.log(out); process.exit(0);
