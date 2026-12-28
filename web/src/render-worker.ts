/** Draws the guest framebuffer. Uploads only rows that changed, at most once per display frame. */
interface Display { memory: WebAssembly.Memory; offset: number; width: number; height: number; control: SharedArrayBuffer }
interface Painter { kind: string; rows(y: number, n: number): void; present(): void; free?(): void }
type WaitAsync = (a: Int32Array, i: number, v: number) => { async: boolean; value: Promise<string> | string };
const waitAsync = (Atomics as unknown as { waitAsync?: WaitAsync }).waitAsync;
let canvas: OffscreenCanvas, d: Display | undefined, ctl: Int32Array, px: Uint8Array, stage: Uint8Array<ArrayBuffer>, painter: Painter | undefined, run = 0, report = false, all = true;

function webgl(w: number, h: number): Painter | undefined {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, desynchronized: true, powerPreference: 'low-power' }) as WebGL2RenderingContext | null; if (!gl) return undefined;
  const sh = (t: number, s: string) => { const o = gl.createShader(t)!; gl.shaderSource(o, s); gl.compileShader(o); return o; }, p = gl.createProgram()!;
  gl.attachShader(p, sh(gl.VERTEX_SHADER, '#version 300 es\nout vec2 v; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; v = vec2(q.x, 1.0 - q.y); gl_Position = vec4(q * 2.0 - 1.0, 0, 1); }'));
  gl.attachShader(p, sh(gl.FRAGMENT_SHADER, '#version 300 es\nprecision mediump float; uniform sampler2D t; in vec2 v; out vec4 c; void main() { c = vec4(texture(t, v).bgr, 1); }'));
  gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return undefined; gl.useProgram(p); const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h); gl.viewport(0, 0, w, h);
  return { kind: 'webgl2', free: () => { gl.deleteTexture(tex); gl.deleteProgram(p); }, rows: (y, n) => gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, w, n, gl.RGBA, gl.UNSIGNED_BYTE, stage, y * w * 4), present: () => gl.drawArrays(gl.TRIANGLES, 0, 3) };
}
function canvas2d(w: number): Painter | undefined {
  const c = canvas.getContext('2d', { alpha: false }) as OffscreenCanvasRenderingContext2D | null; if (!c) return undefined;
  return { kind: 'canvas2d', present() {}, rows(y, n) { const im = c.createImageData(w, n), s = new Uint32Array(stage.buffer, y * w * 4, w * n), o = new Uint32Array(im.data.buffer); for (let i = 0; i < s.length; i++) { const v = s[i]!; o[i] = 0xff000000 | (v & 0xff00) | ((v >> 16) & 0xff) | ((v & 0xff) << 16); } c.putImageData(im, 0, y); } };
}
const next = typeof requestAnimationFrame === 'function' ? (f: () => void) => requestAnimationFrame(f) : (f: () => void) => setTimeout(f, 16);
function frame(id: number): void {
  if (id !== run || !d || !painter) return;
  const seq = Atomics.load(ctl, 0), stride = d.width * 4, dirty = new Uint8Array(d.height), first = all; let any = all;
  for (let i = 1; i < ctl.length; i++) { let b = Atomics.exchange(ctl, i, 0) >>> 0; while (b) { const p = (i - 1) * 32 + (31 - Math.clz32(b & -b)); b &= b - 1; any = true; dirty.fill(1, Math.floor((p * 4096) / stride), Math.floor((p * 4096 + 4095) / stride) + 1); } }
  if (all) { dirty.fill(1); all = false; }
  if (any) {
    for (let y = 0; y < d.height;) { if (!dirty[y]) { y++; continue; } let n = 1; while (y + n < d.height && dirty[y + n]) n++; stage.set(px.subarray(y * stride, (y + n) * stride), y * stride); painter.rows(y, n); y += n; }
    painter.present(); if (first || report) postMessage({ frame: seq, at: performance.timeOrigin + performance.now(), kind: painter.kind });
  }
  const w = waitAsync?.(ctl, 0, seq); if (w?.async) void (w.value as Promise<string>).then(() => next(() => frame(id))); else next(() => frame(id));
}
self.onmessage = ({ data }: MessageEvent<{ canvas?: OffscreenCanvas; force2d?: boolean; report?: boolean; display?: Display }>) => {
  if (data.canvas) { canvas = data.canvas; report = !!data.report; canvas.addEventListener('webglcontextlost', (e) => e.preventDefault()); canvas.addEventListener('webglcontextrestored', () => { painter = d && webgl(d.width, d.height); all = true; }); force2d = !!data.force2d; }
  if (data.display) { d = data.display; canvas.width = d.width; canvas.height = d.height; ctl = new Int32Array(d.control); px = new Uint8Array(d.memory.buffer, d.offset, d.width * d.height * 4); stage = new Uint8Array(px.length); painter?.free?.(); painter = (force2d ? undefined : webgl(d.width, d.height)) ?? canvas2d(d.width); all = true; ++run; if (painter) frame(run); else postMessage({ kind: 'none' }); }
};
let force2d = false;
