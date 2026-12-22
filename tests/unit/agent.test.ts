/** The agent client against a scripted guest: damaged, late and foreign messages. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AgentClient } from '../../web/src/agent.ts';
import { SandboxError } from '../../web/src/errors.ts';
const frame = (type: number, id: number, body = '', len?: number) => { const b = new TextEncoder().encode(body), f = new Uint8Array(9 + b.length), v = new DataView(f.buffer); v.setUint32(0, len ?? b.length, true); f[4] = type; v.setUint32(5, id, true); f.set(b, 9); return f; };
const make = () => { const sent: Array<{ type: number; id: number }> = [], a = new AgentClient((f) => { const v = new DataView(f.buffer); sent.push({ type: f[4]!, id: v.getUint32(5, true) }); }); a.receive(frame(70, 0)); return { a, sent }; };
const code = (c: string) => (e: unknown) => e instanceof SandboxError && e.code === c;

test('a message can arrive in parts of any size', async () => {
  const { a, sent } = make(), p = a.exec('x'), all = [...frame(64, sent[0]!.id, 'hello'), ...frame(66, sent[0]!.id, 'code=3\0signal=0\0ms=1\0timedout=0\0')];
  for (const [i, b] of all.entries()) { a.receive(Uint8Array.of(b)); assert.equal(a.midFrame, i !== 13 && i !== all.length - 1); } const r = await p; assert.deepEqual([r.stdout, r.exitCode], ['hello', 3]);
});
test('a message with a false length ends the requests and takes no memory', async () => { const { a } = make(), p = a.exec('x'); a.receive(frame(64, 1, 'x', 0xffffffff)); await assert.rejects(p, code('io')); assert.equal(a.midFrame, false); assert.equal(a.inflight, 0); });
test('requests end when the guest agent restarts', async () => { const { a } = make(), p = a.exec('x'); a.receive(frame(70, 0)); await assert.rejects(p, code('agent-unavailable')); assert.equal(a.inflight, 0); });
test('a cancelled request is forgotten, and its process is stopped', async () => { const { a, sent } = make(), t = a.track(() => a.exec('x')); t.cancel(new SandboxError('timeout', 'late')); await assert.rejects(t.done, code('timeout')); assert.equal(a.inflight, 0); assert.deepEqual(sent.at(-1), { type: 4, id: sent[0]!.id }); });
test('two clients do not start with the same request number', () => { const n = new Set(Array.from({ length: 20 }, () => { const { a, sent } = make(); a.exec('x').catch(() => {}); return sent[0]!.id; })); assert.ok(n.size > 15); });
test('a command larger than a message is refused at once', async () => assert.rejects(make().a.exec(['echo', 'x'.repeat(1 << 20)]), code('invalid')));
