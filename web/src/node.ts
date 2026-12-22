/** Node entry point: `import { launch } from 'scuba-os'`. Needs no browser. */
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { BootOptions } from './machine.ts';
import { type Endpoint, Sandbox } from './sandbox.ts';
export * from './errors.ts';
export type * from './machine.ts';
export type { ExecOptions, ExecResult, FileInfo, DirEntry } from './agent.ts';
export { Sandbox } from './sandbox.ts';
export const DEFAULT_IMAGES = fileURLToPath(new URL('../../dist/images/', import.meta.url));
export function launch(o: BootOptions & { images?: string } = {}): Promise<Sandbox> {
  const { images = DEFAULT_IMAGES, ...boot } = o;
  const spawn = (): Endpoint => { const w = new Worker(new URL('./node-worker.ts', import.meta.url), { workerData: { images } }); return { post: (m) => w.postMessage(m), onMessage: (f) => w.on('message', f as (m: unknown) => void), onLost: (f) => { w.on('error', (e) => f(String(e))); w.on('exit', (code) => f(`exit code ${code}`)); }, close: () => void w.terminate() }; };
  const s = new Sandbox(spawn); return s.boot(boot).catch((e: unknown) => { s.kill(); throw e; });
}
