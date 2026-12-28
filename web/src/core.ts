/** Thin wrapper over the Wasm core. ABI: emulator/include/scuba.h. */
import { SandboxError } from './errors.ts';
import { blockCompiler } from './webjit.ts';
export interface CoreExports {
  sc_abi(): number; sc_heap_base(): number; sc_ram(): number; sc_scratch(): number; sc_page_flags(): number;
  sc_init(ramMib: number, w: number, h: number, flags: number): number;
  sc_set_disk(dev: number, bytes: number, ro: number): void; sc_set_epoch_us(us: number): void;
  sc_initrd_ptr(len: number): number; sc_boot(initrd: number, cmdline: number, seed: number): number;
  sc_run(insns: number, nowUs: number): number; sc_idle_us(): number; sc_set_ipt(n: number): void;
  sc_console_in(port: number, len: number): number; sc_input(dev: number, type: number, code: number, value: number): number;
  sc_blk_done(tag: number, ok: number): void; sc_blk_inflight(): number; sc_net_rx(len: number): number;
  sc_fb_offset(): number; sc_fb_collect(): number; sc_dirty_clear(): void; sc_touch(page: number): void; sc_page_zero(page: number): number;
  sc_state_size(): number; sc_state(): number; sc_state_loaded(): number; sc_counter(id: number): number;
}
export interface CoreHooks {
  console(port: number, bytes: Uint8Array): void;
  /** 0 done, 1 pending, -1 error. Segments are [RAM offset, length] pairs. */
  blk(dev: number, type: number, sector: number, segs: Uint32Array, tag: number): number;
  net(frame: Uint8Array): void;
}
export const RUN = { BUDGET: 0, IDLE: 1, POWEROFF: 2, REBOOT: 3, PANIC: 4 } as const;
export const FLAG = { NET: 1, VIRTUAL: 2 } as const;
export const PAGE_FLAG = { DIRTY: 1, FB: 2, CODE: 4 } as const;
export const PAGE = 4096;
const WASM_PAGE = 65536, KERNEL_OFFSET = 0x200000;

export class Core {
  readonly memory: WebAssembly.Memory;
  readonly x: CoreExports;
  readonly ram: number;
  readonly ramBytes: number;
  readonly width: number;
  readonly height: number;
  /** Turns hot guest blocks into WebAssembly from now on. A block counts as hot after this many visits. */
  readonly compile: (visits?: number) => void;
  u8: Uint8Array;
  constructor(module: WebAssembly.Module, hooks: CoreHooks, o: { ramMib: number; width: number; height: number; flags: number }) {
    this.memory = new WebAssembly.Memory({ initial: 320, maximum: 10240, shared: true });
    const view = () => new Uint8Array(this.memory.buffer);
    const jit = blockCompiler(module, this.memory);
    const instance = new WebAssembly.Instance(module, {
      env: { memory: this.memory },
      host: {
        host_compile: jit.compile,
        host_console_out: (port: number, p: number, n: number) => hooks.console(port, view().slice(p, p + n)),
        host_blk: (dev: number, type: number, sector: number, segs: number, n: number, tag: number) =>
          hooks.blk(dev, type, sector >>> 0, new Uint32Array(this.memory.buffer, segs, n * 2).slice(), tag),
        host_net_tx: (p: number, n: number) => hooks.net(view().slice(p, p + n)),
      },
    });
    this.x = instance.exports as unknown as CoreExports;
    this.compile = (visits = 3000) => jit.start(instance.exports, visits);
    if (this.x.sc_abi() !== 1) throw new Error('core ABI mismatch');
    this.ramBytes = o.ramMib * 1048576;
    const need = this.x.sc_heap_base() + this.ramBytes - this.memory.buffer.byteLength;
    try { if (need > 0) this.memory.grow(Math.ceil(need / WASM_PAGE)); } catch { throw new SandboxError('unsupported', `this browser cannot give the machine ${o.ramMib} MiB of memory`); }
    this.u8 = view();
    const rc = this.x.sc_init(o.ramMib, o.width, o.height, o.flags);
    if (rc) throw new Error(`core init failed (${rc})`);
    this.ram = this.x.sc_ram(); this.width = o.width; this.height = o.height;
  }
  boot(kernel: Uint8Array, initrd: Uint8Array, cmdline: string, seed: Uint8Array): void {
    this.u8.set(kernel, this.ram + KERNEL_OFFSET);
    this.u8.set(initrd, this.x.sc_initrd_ptr(initrd.length));
    const c = new TextEncoder().encode(cmdline), s = this.x.sc_scratch(); if (c.length > 2048) throw new SandboxError('invalid', 'the kernel command line is longer than 2048 bytes');
    this.u8.set(c, s); this.u8.set(seed, s + c.length);
    if (this.x.sc_boot(initrd.length, c.length, seed.length)) throw new Error('core boot failed');
  }
  /** Returns how many bytes the guest-side ring accepted. */
  consoleIn(port: number, bytes: Uint8Array): number {
    const n = Math.min(bytes.length, 32768); this.u8.set(bytes.subarray(0, n), this.x.sc_scratch());
    return this.x.sc_console_in(port, n);
  }
  /** False when the guest cannot take the frame now. A frame that is too large is dropped. */
  netIn(frame: Uint8Array): boolean { if (frame.length > 2048) return true; this.u8.set(frame, this.x.sc_scratch()); return this.x.sc_net_rx(frame.length) === 0; }
  get state(): Uint8Array { const p = this.x.sc_state(); return this.u8.subarray(p, p + this.x.sc_state_size()); }
  get pageFlags(): Uint8Array { const p = this.x.sc_page_flags(); return this.u8.subarray(p, p + this.ramBytes / PAGE); }
  /** Framebuffer as RGBA, opaque. */
  readFramebuffer(x = 0, y = 0, w = this.width, h = this.height): Uint8ClampedArray<ArrayBuffer> {
    const base = (this.ram + this.x.sc_fb_offset()) >> 2, src = new Uint32Array(this.memory.buffer), out = new Uint32Array(w * h);
    for (let r = 0; r < h; r++) for (let c = 0, s = base + (y + r) * this.width + x, d = r * w; c < w; c++) {
      const v = src[s + c]!; out[d + c] = 0xff000000 | (v & 0xff00) | ((v >> 16) & 0xff) | ((v & 0xff) << 16);
    }
    return new Uint8ClampedArray(out.buffer);
  }
}
