/** Browser entry point: `import { launch } from './scuba.js'`. */
import type { BootOptions } from './machine.ts';
import { type Endpoint, Sandbox } from './sandbox.ts';
export * from './errors.ts';
export { Sandbox } from './sandbox.ts';
export { attachInput, mac } from './input.ts';
export type * from './machine.ts';
declare const VM_WORKER: string, RENDER_WORKER: string;  // file names, set by the build
export interface LaunchOptions extends BootOptions {
  /** Folder with manifest.json. Default: `images/` next to this script's folder. */ images?: string;
  onCreate?: (vm: Sandbox) => void;
  /** Everything is downloaded, checked and compiled. The machine starts when this is done, so its start has no download in it. */ onLoaded?: () => unknown;
}
/** Names what this browser lacks. An empty list means it can run the machine. */
export function missingFeatures(): string[] {
  const simd = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]), out: string[] = [];
  if (!globalThis.isSecureContext) out.push('a secure page (HTTPS or localhost)'); if (!globalThis.crossOriginIsolated) out.push('cross-origin isolation (the COOP and COEP headers)');
  if (typeof SharedArrayBuffer !== 'function') out.push('SharedArrayBuffer'); if (!WebAssembly.validate(simd)) out.push('WebAssembly SIMD'); if (typeof HTMLCanvasElement.prototype.transferControlToOffscreen !== 'function') out.push('OffscreenCanvas'); return out;
}
export function launch(o: LaunchOptions = {}): Promise<Sandbox> {
  const { images = new URL('../images/', import.meta.url).href, onCreate, onLoaded, ...boot } = o, base = new URL(images, location.href).href;
  const spawn = (): Endpoint => { const w = new Worker(new URL(VM_WORKER, import.meta.url), { type: 'module', name: 'scuba-vm' }); w.postMessage({ base }); return { post: (m) => w.postMessage(m), onMessage: (f) => { w.onmessage = (e) => f(e.data as never); }, onLost: (f) => { w.onerror = (e) => f(e.message || 'its script did not load'); }, close: () => { w.postMessage({ close: true }); setTimeout(() => w.terminate(), 300); } }; };  // the worker first deletes its overlay file
  const vm = new Sandbox(spawn); onCreate?.(vm); return (async () => { if (onLoaded) { await vm.prepare(boot); await onLoaded(); } return vm.boot(boot); })().catch((e: unknown) => { vm.kill(); throw e; });
}
export interface Screen {
  attach(vm: Sandbox): void;
  /** The first frame of a new or restored display, then every frame if report is set. */
  onFrame?: (at: number, seq: number) => void;
  onError?: () => void;
  kind: string;
  close(): void;
}
/** Draws a sandbox on a canvas from its own worker. A canvas can be used once. */
export function createScreen(canvas: HTMLCanvasElement, o: { force2d?: boolean; report?: boolean } = {}): Screen {
  const w = new Worker(new URL(RENDER_WORKER, import.meta.url), { type: 'module', name: 'scuba-render' }), off = canvas.transferControlToOffscreen(); w.postMessage({ canvas: off, ...o }, [off]); let undo: (() => void) | undefined;
  const s: Screen = { kind: 'pending', close: () => { undo?.(); w.terminate(); }, attach(vm) { undo?.(); const show = (d: NonNullable<Sandbox['display']>) => w.postMessage({ display: { memory: d.memory, offset: d.offset, width: d.width, height: d.height, control: d.control } }); if (vm.display) show(vm.display); undo = vm.on((e) => { if (e.type === 'display') show(e); }); } };
  w.onerror = (e) => { if (s.onError) { e.preventDefault(); s.onError(); } };
  w.onmessage = ({ data }: MessageEvent<{ kind?: string; frame?: number; at?: number }>) => {
    if (data.kind) s.kind = data.kind;
    if (data.kind === 'none') s.onError?.();
    if (data.frame !== undefined) s.onFrame?.(data.at!, data.frame);
  };
  return s;
}
/** Attach after boot so the first picture cannot be the empty startup screen. */
export async function showDesktop(screen: Screen, vm: Sandbox): Promise<void> {
  // Chrome 114 and Safari 17.0 predate Promise.withResolvers.
  const painted = new Promise<void>((resolve, reject) => {
    screen.onFrame = () => resolve();
    screen.onError = () => reject(new Error('The screen did not start.'));
  });
  const timer = setTimeout(screen.onError!, 10_000);
  const unsubscribe = vm.on((e) => { if (e.type === 'exit') screen.onError?.(); });
  try { screen.attach(vm); await painted; }
  finally { clearTimeout(timer); unsubscribe(); delete screen.onFrame; delete screen.onError; }
}
