import { Core, FLAG } from '../../web/src/core.ts';
import { concat } from '../../web/src/agent.ts';
import { zstdDecoder } from '../../web/src/zstd.ts';
import type { Manifest } from '../../web/src/machine.ts';
import type { ImageIndex } from '../../web/src/disk.ts';

const commands = {
  shell: 'i=0; while [ $i -lt 12000 ]; do i=$((i+1)); done; echo $i',
  sha: 'dd if=/dev/zero bs=1M count=24 2>/dev/null | sha256sum',
  desktop: 'i=0; while [ ! -e /run/desktop-ready ]; do i=$((i+1)); [ $i -gt 3000 ] && exit 1; sleep 0.01; done; echo ready',
};
export type Work = keyof typeof commands;
export interface Sample {
  boot: number; work: number; total: number; compiled: number; entered: number;
  blocks: number; flushes: number; walks: number;
  result: { output: string; exit: string; count: number; bootCount: number; instructions: number; hash: string; slices: string[] };
}
type Digest = (parts: Uint8Array[]) => Promise<string>;
const enc = new TextEncoder(), dec = new TextDecoder();
function request(command: string) {
  const b = enc.encode(`cmd=${command}\0`), frame = new Uint8Array(b.length + 18);
  new DataView(frame.buffer).setUint32(0, b.length, true);
  frame.set([1, 7], 4); frame.set(b, 9); frame.set([3, 7], b.length + 13);
  return frame;
}

export async function prepare(load: (name: string) => Promise<Uint8Array<ArrayBuffer>>) {
  const json = async (file: string) => JSON.parse(dec.decode(await load(file)));
  const m: Manifest = await json('manifest.json');
  const unpack = zstdDecoder(await WebAssembly.compile(await load(m.zstd)));
  const kernel = unpack(await load(m.kernel.file), m.kernel.size), initrd = unpack(await load(m.initramfs.file), m.initramfs.size);
  const disks = await Promise.all([m.root!, m.data!].map(async name => {
    const index: ImageIndex = await json(name), bytes = await load(index.file);
    let start = 0;
    const chunks = index.chunks.map(([n], i) => {
      start += n;
      return n ? unpack(bytes.subarray(start - n, start), Math.min(index.chunkSize, index.size - i * index.chunkSize)) : undefined;
    });
    return { ...index, chunks };
  }));
  const modules = await Promise.all(['old.wasm', 'new.wasm'].map(async n => WebAssembly.compile(await load(n))));
  /** Mode 0 interprets and 1 compiles after the start, as a machine does. 2 compiles from the first instruction, and 3 also on the second visit. */
  return async (work: Work, mode: number, digest: Digest, every = false, afterInit?: () => void): Promise<Sample> => {
    const desktop = work === 'desktop', events: Uint8Array[] = [], slices: string[] = [], overlay = new Map<number, Uint8Array>();
    let agent: Uint8Array = new Uint8Array(), output = '', exit = '', serial = '';
    const record = (...nums: number[]) => events.push(new Uint8Array(new Uint32Array(nums).buffer));
    const c: Core = new Core(modules[mode ? 1 : 0]!, {
      console(port, bytes) {
        record(port, bytes.length); events.push(bytes);
        if (port === 1) agent = concat([agent, bytes]); else serial += dec.decode(bytes);
      },
      net(bytes) { record(9, bytes.length); events.push(bytes); },
      blk(dev, type, sector, segs, tag) {
        record(16, dev, type, sector, tag, segs.length, ...segs);
        if (type === 4) return 0;
        const d = disks[dev]!; let off = sector * 512;
        for (let i = 0; i < segs.length; i += 2) {
          const p = c.ram + segs[i]!, n = segs[i + 1]!;
          if (type === 1) events.push(c.u8.slice(p, p + n));
          for (let j = 0; j < n;) {
            const b = Math.floor(off / d.chunkSize), at = off % d.chunkSize, size = Math.min(n - j, d.chunkSize - at);
            let chunk = (dev ? overlay.get(b) : undefined) ?? d.chunks[b];
            if (type === 1) {
              if (!dev) throw Error('write to root');
              if (!overlay.has(b)) { chunk = chunk?.slice() ?? new Uint8Array(d.chunkSize); overlay.set(b, chunk); }
              chunk!.set(c.u8.subarray(p + j, p + j + size), at);
            } else if (chunk) c.u8.set(chunk.subarray(at, at + size), p + j);
            else c.u8.fill(0, p + j, p + j + size);
            off += size; j += size;
          }
        }
        return 0;
      },
    }, { ramMib: 128, width: 1024, height: 768, flags: FLAG.VIRTUAL });
    const { x } = c;
    afterInit?.();
    if (mode > 1) c.compile(mode === 2 ? undefined : 2);
    if (desktop) disks.forEach((d, i) => x.sc_set_disk(i, d.size, i === 0 ? 1 : 0));
    x.sc_set_epoch_us(1.7e15);
    c.boot(kernel, initrd, `quiet console=hvc0 panic=-1 scuba.mode=${desktop ? 'desktop' : 'shell'}`, new Uint8Array(64).fill(0x5a));
    const hash = () => digest([c.state, c.u8.subarray(c.ram, c.ram + c.ramBytes), c.pageFlags.map(f => f & 3), ...events]);
    let boot = 0, bootCount = 0, ms = 0, count = 0, send: Uint8Array = new Uint8Array();
    while (!exit) {
      if (++count > 5000) throw Error(`timeout at ${x.sc_counter(6)}: ${serial}`);
      if (send.length) send = send.subarray(c.consoleIn(1, send));
      const t = performance.now(), r = x.sc_run(1e6, 0); ms += performance.now() - t;
      if (r > 1) throw Error(`guest stopped: ${r} ${serial}`);
      record(101, r);
      if (every) slices.push(`${x.sc_counter(0)} ${x.sc_counter(6)} ${await hash()}`);
      record(102, x.sc_fb_collect());
      while (agent.length >= 9) {
        const n = new DataView(agent.buffer, agent.byteOffset).getUint32(0, true), type = agent[4];
        if (agent.length < n + 9) break;
        const body = dec.decode(agent.subarray(9, n + 9)); agent = agent.subarray(n + 9);
        if (type === 70 && !bootCount) { boot = ms; bootCount = x.sc_counter(0); if (mode === 1 && !desktop) c.compile(); send = request(commands[work]); }
        else if (type === 64 || type === 65) output += body;
        else if (type === 66) exit = body;
      }
    }
    if (!exit.split('\0').includes('code=0')) throw Error(`${exit}: ${output}`);
    return {
      boot, work: ms - boot, total: ms, compiled: x.sc_counter(8), entered: x.sc_counter(9), blocks: x.sc_counter(2), flushes: x.sc_counter(3), walks: x.sc_counter(7),
      result: { output, exit, count, bootCount, instructions: x.sc_counter(0) - bootCount, hash: await hash(), slices }
    };
  };
}
