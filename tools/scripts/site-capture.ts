/**
 * Records what the site shows, from the real product, into site/assets/. Nothing in there is drawn or typed by hand.
 * Run it after a build: `npm run site:capture`. It needs dist/, the `scuba` binary and cwebp.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, deflateSync } from 'node:zlib';
import { launch } from '../../web/src/node.ts';
import { compose, line, SIZE } from '../../site/scene.ts';

const root = fileURLToPath(new URL('../../', import.meta.url)), out = `${root}site/assets/`;
mkdirSync(out, { recursive: true });
const screen = (name: string, png: Uint8Array) => { const t = `${tmpdir()}/scuba-${process.pid}.png`; writeFileSync(t, png); execFileSync('cwebp', ['-quiet', '-lossless', '-z', '9', t, '-o', `${out}${name}.webp`]); rmSync(t); console.log(`${name}.webp`); };
const put = (name: string, data: Uint8Array | string) => { writeFileSync(out + name, data); console.log(name.padEnd(20), data.length); };
const idle = { quietMs: 300, timeoutMs: 20_000 };

/** A PNG with 256 colours, from `a` for 0 to `b` for 255. */
function shades(px: Uint8Array, w: number, h: number, a: number[], b: number[]): Buffer {
  const crc = (b: Uint8Array) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; };
  const chunk = (t: string, d: Uint8Array) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length); b.write(t, 4, 'latin1'); b.set(d, 8); b.writeUInt32BE(crc(b.subarray(4, 8 + d.length)), 8 + d.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 3, 0, 0, 0], 8); const colours = Uint8Array.from({ length: 768 }, (_, i) => { const t = Math.floor(i / 3) / 255; return Math.round(a[i % 3]! + (b[i % 3]! - a[i % 3]!) * t); });
  const raw = Buffer.alloc((w + 1) * h); for (let y = 0; y < h; y++) raw.set(px.subarray(y * w, (y + 1) * w), y * (w + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('PLTE', colours), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())]);
}

const manifest = JSON.parse(readFileSync(`${root}dist/images/manifest.json`, 'utf8')) as { core: string };

// The processor, as it goes over the network: one pixel for each byte.
{ const b = brotliCompressSync(readFileSync(`${root}dist/images/${manifest.core}`)), w = 186, h = Math.floor(b.length / w); put('bytes.png', shades(b.subarray(0, w * h), w, h, [15, 50, 59], [255, 198, 41])); }

// The machine of the first screen: its picture, its memory, its disk and its log.
{
  const vm = await launch({ mode: 'desktop', ...SIZE }); await vm.waitForIdle(idle); screen('empty', await vm.screenshot());
  put('log.txt', (await vm.exec('dmesg')).stdout);
  const chunks = await vm.touchedChunks(), index = JSON.parse(readFileSync(`${root}dist/images/${(manifest as unknown as { root: string }).root}`, 'utf8')) as Record<string, unknown>;
  const total = (index.offsets as number[] | undefined)?.length ?? (Object.values(index).find((v) => Array.isArray(v)) as unknown[]).length;
  put('disk.json', JSON.stringify({ total, bytes: 131_072, read: chunks[0]!.sort((a, b) => a - b) }));
  await compose(vm); screen('poster', await vm.screenshot());
  const { pages, ramMib } = await vm.exportSnapshot(), map = new Uint8Array(ramMib * 256); for (const p of pages) map[p] = 255; put('memory.png', shades(map, 256, map.length / 256, [20, 66, 76], [198, 232, 229])); put('memory.json', JSON.stringify({ used: pages.length, total: map.length }));
  const s = await vm.snapshot(); await vm.type('rm -rf /*\n'); await vm.waitForIdle({ quietMs: 700, timeoutMs: 30_000 }); await line(vm, 'ls'); await line(vm, 'uname'); screen('wrecked', await vm.screenshot());
  console.log('restore', await vm.restore(s.id)); vm.kill();
}

// A session of an agent with the MCP server. The calls and the answers are the real ones.
{
  const p = spawn(`${root}native/target/release/scuba`, ['mcp', '--dist', `${root}dist`], { stdio: ['pipe', 'pipe', 'inherit'] }), wait = new Map<number, (v: never) => void>(); let id = 0;
  createInterface({ input: p.stdout }).on('line', (l) => { const m = JSON.parse(l) as { id?: number; result?: unknown; error?: unknown }; if (m.error) throw new Error(JSON.stringify(m.error)); if (m.id !== undefined) wait.get(m.id)?.(m.result as never); });
  const send = (method: string, params: unknown) => new Promise<{ content: Array<{ type: string; text?: string; data?: string }>; isError?: boolean; structuredContent?: Record<string, unknown> }>((ok) => { wait.set(++id, ok as never); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  await send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'site-capture', version: '1' } }); p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const steps: Array<{ tool: string; args: Record<string, unknown>; ms: number; answer: string; picture: string }> = []; let vmId = '';
  const call = async (tool: string, args: Record<string, unknown>, say: (r: Record<string, unknown>) => string) => {
    const t = performance.now(), r = await send('tools/call', { name: tool, arguments: vmId ? { vm: vmId, ...args } : args }), ms = performance.now() - t; if (r.isError) throw new Error(JSON.stringify(r.content));
    const v = r.structuredContent ?? {}; vmId ||= String(v.vm); const pic = await send('tools/call', { name: 'screenshot', arguments: { vm: vmId } }), n = `agent-${steps.length}`; screen(n, Buffer.from(pic.content.find((c) => c.type === 'image')!.data!, 'base64'));
    steps.push({ tool, args, ms: Math.round(ms * 10) / 10, answer: say(v), picture: `${n}.webp` }); return v;
  };
  await call('vm_create', { mode: 'desktop', width: 960, height: 640 }, (v) => `${v.vm}, desktop, no network`);
  await call('write_file', { path: '/root/total.awk', content: '{ sum += $2 }\nEND { print "total", sum }\n' }, () => 'written');
  await call('exec', { command: "printf 'tea 3\\nrice 4\\nfish 9\\n' > shop.txt; awk -f total.awk shop.txt", cwd: '/root' }, (v) => String(v.stdout).trim());
  await call('snapshot', { label: 'before' }, (v) => String(v.snapshot ?? v.id));
  const snap = steps.at(-1)!.answer;
  await call('act', { actions: [{ type: 'click', x: 16, y: 624 }, { type: 'wait_idle' }, { type: 'type', text: 'awk -f total.awk shop.txt\n' }, { type: 'wait_idle' }] }, () => 'screenshot');
  await call('act', { actions: [{ type: 'type', text: 'rm -rf /bin /usr /root/*\n' }, { type: 'wait_idle', quiet_ms: 400 }, { type: 'type', text: 'ls\n' }, { type: 'wait_idle' }] }, () => 'screenshot');
  await call('restore', { snapshot: snap }, (v) => `${Number(v.restore_ms).toFixed(1)} ms`);
  await call('exec', { command: 'ls /root' }, (v) => String(v.stdout).trim().replaceAll('\n', '  '));
  put('agent.json', `${JSON.stringify(steps, null, 1)}\n`); p.stdin.end();
}
