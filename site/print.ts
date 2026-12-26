/** Pictures of the computer as prints: white, carbon and ink, one sample for each cell of the page. Nothing here is announced, and the pointer goes through it. */
import type { Sandbox } from '../web/src/sandbox.ts';
import { cells } from './brand/diver.js';

/** An empty picture for the page. */
export const sheet = (name: string): HTMLCanvasElement => { const c = document.createElement('canvas'); c.className = name; c.setAttribute('aria-hidden', 'true'); c.hidden = true; return c; };
/** To write a state or a text that is there already makes the browser look at the styles again. So these two only write what is new, and a text keeps its node. */
export const hide = (e: HTMLElement, off: boolean): void => { if (e.hidden !== off) e.hidden = off; };
export const say = (e: HTMLElement, text: string): void => { const t = e.firstChild; if (!(t instanceof Text) || t.nextSibling) e.textContent = text; else if (t.data !== text) t.data = text; };
export const blank = (width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] => { const c = document.createElement('canvas'); c.width = width; c.height = height; return [c, c.getContext('2d', { willReadFrequently: true })!]; };
export const light = (r: number, g: number, b: number) => r * 0.3 + g * 0.59 + b * 0.11;
export const part = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a))), smooth = (v: number) => v * v * (3 - 2 * v);
/** How light a dot prints, from 0 to 1, for a part of the picture in row `j`. Dark parts are lifted a little, so that the wallpaper has dots, and the first rows more than the rest. */
export const lifted = (v: number, j: number, height: number) => Math.min(1, v ** 0.72 * (1.06 + 0.5 * Math.max(0, 1 - (8 * j) / height)));
/** What the computer shows now, one tone from 0 to 255 for each dot. It comes from the memory of the machine, where the guest draws. */
function grey(vm: Sandbox | undefined, width: number, height: number): Uint8Array | undefined {
  const d = vm?.display; if (!d || width < 2 || height < 2) return undefined; const from = new Uint32Array(d.memory.buffer, d.offset, d.width * d.height), to = new Uint8Array(width * height), span = (i: number, n: number, all: number): [number, number] => { const a = Math.floor((i * all) / n); return [a, Math.max(a + 1, Math.floor(((i + 1) * all) / n))]; }, columns = Array.from({ length: width }, (_, i) => span(i, width, d.width));
  for (let j = 0; j < height; j++) { const [y0, y1] = span(j, height, d.height); for (let i = 0; i < width; i++) { const [x0, x1] = columns[i]!; let sum = 0; for (let y = y0; y < y1; y++) for (let k = y * d.width + x0, end = y * d.width + x1; k < end; k++) { const v = from[k]!; sum += light((v >> 16) & 255, (v >> 8) & 255, v & 255); } to[j * width + i] = Math.round(255 * lifted(sum / ((y1 - y0) * (x1 - x0)) / 255, j, height)); } }
  return to;
}
const picture = (g: Uint8Array, width: number, height: number): HTMLCanvasElement => { const [to, x] = blank(width, height), out = x.createImageData(width, height), px = new Uint32Array(out.data.buffer); g.forEach((v, i) => { px[i] = 0xff000000 | (v << 16) | (v << 8) | v; }); x.putImageData(out, 0, 0); return to; };
export const shown = (vm: Sandbox | undefined, width: number, height: number): HTMLCanvasElement | undefined => { const g = grey(vm, width, height); return g && picture(g, width, height); };

/** The same from a picture of the page, for a computer that does not run. */
export const copied = (img: HTMLImageElement, width: number, height: number): HTMLCanvasElement | undefined => { if (!img.complete || !img.naturalWidth) { img.loading = 'eager'; return undefined; } const [, x] = blank(width, height); x.drawImage(img, 0, 0, width, height); const d = x.getImageData(0, 0, width, height).data, g = new Uint8Array(width * height); for (let i = 0; i < g.length; i++) g[i] = Math.round(255 * lifted(light(d[4 * i]!, d[4 * i + 1]!, d[4 * i + 2]!) / 255, Math.floor(i / width), height)); return picture(g, width, height); };

// ---- the parts of the computer
const VERTEX = '#version 300 es\nin vec4 at; in vec2 uv; out vec2 v; void main(){ v=uv; gl_Position=at; }';
/** kind 0: a face, from its picture. Bright is white, the middle is carbon, dark is ink. 1: a white line. 2: a side, in carbon and ink. */
const FRAGMENT = `#version 300 es
precision highp float; uniform sampler2D P; uniform float tone; uniform int kind; in vec2 v; out vec4 O;
const vec3 INK=vec3(.0314,.0431,.0510), CARBON=vec3(.2275,.2549,.2784);
float bayer(vec2 p){ ivec2 q=ivec2(p)&7; int x=q.x^q.y, y=q.y; int n=((x&1)<<5)|((y&1)<<4)|(((x>>1)&1)<<3)|(((y>>1)&1)<<2)|(((x>>2)&1)<<1)|((y>>2)&1); return (float(n)+.5)/64.; }
void main(){ float a=bayer(floor(gl_FragCoord.xy)); if(kind==1){ O=vec4(1); return; } if(kind==2){ O=vec4(tone>a?CARBON:INK,1.); return; } float l=pow(texture(P,v).r,1.35); O=vec4(l*tone>a?vec3(1):l*1.1+.22>a?CARBON:INK,1.); }`;
/** Corners of one flat piece, clockwise from the upper left: x and y in CSS pixels, times w, and w. */
type Piece = number[][];
interface Slab { picture: number; bright: number; face: Piece; rim: Piece; sides: Piece[] }
/** One hidden WebGL canvas draws all prints. The print has the grid of the page and not of the part, so its dots stay even when the part is turned. The browser builds the program beside the page: until `ready`, nothing can be drawn, and then `again` is called. `size` makes room for a print before somebody scrolls, because that makes the page wait for the graphics. */
function press(again: () => void): { ready(): boolean; size(width: number, height: number): void; picture(i: number, source: HTMLCanvasElement): void; draw(to: HTMLCanvasElement, slabs: Slab[], width: number, height: number, cell: number, slip: number, seed: number): void } | undefined {
  const canvas = document.createElement('canvas'), gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: true, depth: false }); if (!gl) return undefined;
  const kept: HTMLCanvasElement[] = [], data = new Float32Array(24), UV = [[0, 0], [1, 0], [1, 1], [0, 1]] as const; let made: WebGLTexture[] = [], kind: WebGLUniformLocation | null = null, tone: WebGLUniformLocation | null = null, program: WebGLProgram, late: KHR_parallel_shader_compile | null, built = false, timer: ReturnType<typeof setTimeout> | undefined;
  const load = (i: number) => { made[i] ??= gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, made[i]!); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, kept[i]!); gl.generateMipmap(gl.TEXTURE_2D); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v); };
  const start = (): void => {  // a restored canvas has to ask for its extension again
    built = false; late = gl.getExtension('KHR_parallel_shader_compile'); const p = program = gl.createProgram(); for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) { const s = gl.createShader(type)!; gl.shaderSource(s, source); gl.compileShader(s); gl.attachShader(p, s); } gl.bindAttribLocation(p, 0, 'at'); gl.bindAttribLocation(p, 1, 'uv'); gl.linkProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16); made = []; kept.forEach((_, i) => load(i)); wait();
  };
  const size = (width: number, height: number) => { if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; } };
  const put = (q: Piece, k: number, t: number, width: number, height: number) => { gl.uniform1i(kind, k); gl.uniform1f(tone, t); q.forEach(([x, y, w], i) => data.set([(2 * x!) / width - w!, w! - (2 * y!) / height, 0, w!, ...UV[i]!], i * 6)); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data); gl.drawArrays(k === 1 ? gl.LINE_LOOP : gl.TRIANGLE_FAN, 0, 4); };
  /** Every other question to the program makes the page wait until it is built, so this one comes first. The first use of a program takes time too, so one small piece is drawn at once. */
  const wait = (): void => {
    clearTimeout(timer); if (gl.isContextLost()) return; if (late && !gl.getProgramParameter(program, late.COMPLETION_STATUS_KHR)) { timer = setTimeout(wait, 30); return; } if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program); kind = gl.getUniformLocation(program, 'kind'); tone = gl.getUniformLocation(program, 'tone'); built = true; for (const k of [0, 1, 2]) put([[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], k, 0, canvas.width, canvas.height); again();
  };
  start(); canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); again(); }); canvas.addEventListener('webglcontextrestored', start);
  return {
    ready: () => built && !gl.isContextLost(), size, picture(i, source) { kept[i] = source; load(i); },
    draw(to, slabs, width, height, cell, slip, seed) {
      size(width, height); if (to.width !== width || to.height !== height) { to.width = width; to.height = height; } gl.viewport(0, 0, width, height); gl.clear(gl.COLOR_BUFFER_BIT); const lay = (q: Piece, k: number, t = 0) => put(q, k, t, width * cell, height * cell);
      for (const s of slabs) { s.sides.forEach((q, i) => lay(q, 2, i ? 0.4 : 1)); lay(s.rim, 2); if (made[s.picture]) { gl.bindTexture(gl.TEXTURE_2D, made[s.picture]!); lay(s.face, 0, s.bright); } lay(s.rim, 1); }
      const x = to.getContext('2d')!; x.clearRect(0, 0, width, height); if (slip < 0.01) { x.drawImage(canvas, 0, 0); return; }
      for (let y = 0; y < height; y += 13) { const v = Math.sin(y + seed * 78.233) * 43758.5453, r = v - Math.floor(v); x.drawImage(canvas, 0, y, width, 13, r > 0.45 ? Math.round((r - 0.72) * slip * 90) : 0, y, width, 13); }
    },
  };
}
const asked = new WeakSet<HTMLImageElement>();
/** The picture of a plate in grey, stretched from black to white. When it is still on the way, `again` says that it has come. */
function levels(plate: HTMLElement, width: number, height: number, again: () => void): HTMLCanvasElement | undefined {
  const i = plate.querySelector('img')!; if (!i.complete || !i.naturalWidth) { if (!asked.has(i)) { asked.add(i); i.addEventListener('load', again, { once: true }); i.loading = 'eager'; } return undefined; } const [c, x] = blank(width, height); x.drawImage(i, 0, 0, width, height); const d = x.getImageData(0, 0, width, height), at = (k: number) => light(d.data[k]!, d.data[k + 1]!, d.data[k + 2]!); let low = 255, high = 0;
  for (let k = 0; k < d.data.length; k += 4) { low = Math.min(low, at(k)); high = Math.max(high, at(k)); } for (let k = 0; k < d.data.length; k += 4) d.data.fill((255 * (at(k) - low)) / Math.max(1, high - low), k, k + 3); x.putImageData(d, 0, 0); return c;
}
/** The face of each part in grey, in the order of the parts. Undefined while its picture is on the way. */
const FACES: Array<(plate: HTMLElement, again: () => void) => HTMLCanvasElement | undefined> = [
  (plate, again) => levels(plate, 480, 320, again),
  (plate) => {  // the log breaks its lines like the page does
    const [c, x] = blank(824, 549); x.fillRect(0, 0, 824, 549); x.font = '500 18px "Martian Mono"'; x.fillStyle = '#fff'; let y = 38;
    for (let rest of plate.querySelector('pre')!.textContent!.split('\n')) while (rest && y < 540) { let n = rest.length; while (n > 1 && x.measureText(rest.slice(0, n)).width > 772) n--; if (n < rest.length && rest.lastIndexOf(' ', n) > 0) n = rest.lastIndexOf(' ', n) + 1; x.fillText(rest.slice(0, n), 26, y); rest = rest.slice(n); y += 28.5; } return c;
  },
  (plate, again) => levels(plate, 186, 122, again),
  (plate, again) => { const pages = levels(plate, 256, 128, again); if (!pages) return undefined; const [c, x] = blank(1024, 682); x.imageSmoothingEnabled = false; x.drawImage(pages, 0, 0, 1024, 682); for (let i = 0; i < 32; i++) x.fillRect(i * 32, 0, 5, 682); for (let i = 0; i < 16; i++) x.fillRect(0, i * 42.6, 1024, 5); return c; },
  (plate) => { const [c, x] = blank(930, 624); x.scale(6, 6); x.fillStyle = '#111'; x.fillRect(0, 0, 155, 104); for (const r of plate.querySelectorAll('rect')) { x.fillStyle = r.classList.contains('read') ? '#fff' : '#4a4a4a'; x.fillRect(Number(r.getAttribute('x')) + 3, Number(r.getAttribute('y')) + 3, 9, 10); } return c; },
];
/** Where a part is on the turned rig, and how bright it prints. */
export interface Place { y: number; z: number; bright: number }
/** The layout around the parts: half the width and half the height of a part, the place of the rig, and the size of the scene. The caller asks for it before it writes anything, so the browser lays the page out only once for each picture. */
export interface Seat { W: number; H: number; x: number; y: number; wide: number; high: number }
export interface Prints {
  /** Draws every part except `lit`: those under it behind the real one, and those over it in front. `m` is the turn of the rig, `deep` the thickness of a part, `u` the unit of the page. True while rows still slip, and undefined before the browser has built the program or after it has taken its graphics away: then the real parts show. */
  draw(m: DOMMatrix, places: Place[], lit: number, deep: number, u: number, calm: number, now: number, at: Seat): boolean | undefined;
  hide(): void;
  /** Makes the pictures of the parts before somebody scrolls. */
  ready(): void;
  /** Looks at the screen of the guest again. True when it shows something else. The guest also draws when nothing changes. */
  fresh(): boolean;
}
export function prints(rig: HTMLElement, plates: HTMLElement[], vm: () => Sandbox | undefined, again: () => void): Prints | undefined {
  const out = press(again); if (!out) return undefined; const back = sheet('print'), front = sheet('print'), has: boolean[] = [], beat = () => { const d = vm()?.display; return d ? Atomics.load(new Int32Array(d.control), 0) : -1; }; rig.before(back); rig.after(front); let was = -1, turned = -1e9, seed = 1, taken = -1e9, last = -1, screen: Uint8Array | undefined;
  const look = () => { const b = beat(), g = b === last ? undefined : grey(vm(), 480, 320); if (!g) return false; last = b; if (screen && g.every((v, i) => v === screen![i])) return false; screen = g; out.picture(0, picture(g, 480, 320)); return true; };
  const room = (w: number, h: number) => { cells(front, w, h); return cells(back, w, h); }, gone = () => { was = -1; hide(back, true); hide(front, true); };
  const ready = () => { plates.forEach((p, i) => { const c = has[i] ? undefined : FACES[i]!(p, again); if (c) { out.picture(i, c); has[i] = true; } }); };
  return {
    ready() { ready(); const { clientWidth: w, clientHeight: h } = rig.parentElement!, { width, height } = room(w, h); out.size(width, height); }, fresh: look, hide: gone,
    draw(m, places, lit, deep, u, calm, now, { W, H, x: ox, y: oy, wide, high }) {
      if (!out.ready()) { gone(); return undefined; } ready(); if (lit && now - taken > 240) { taken = now; look(); }
      if (was !== lit) { if (was >= 0) { turned = now; seed += 1.7; } was = lit; } const slip = Math.max(0, 1 - (now - turned) / 280) * calm;  // rows slip once when another part has its turn
      const X = W + 4.5 * u + 1, Y = H + 4.5 * u + 1, { cell: c, width, height } = room(wide, high);
      const slabs = places.map(({ y, z, bright }, picture): Slab => {
        const at = (a: number, b: number, d = 0) => { const q = m.transformPoint({ x: a, y: b + y, z: z - d }); return [q.x + ox * q.w, q.y + oy * q.w, q.w]; }, box = (a: number, b: number) => [at(-a, -b), at(a, -b), at(a, b), at(-a, b)], side = (a: number, b: number, e: number, f: number) => [at(a, b), at(e, f), at(e, f, deep), at(a, b, deep)];
        const faces = (q: Piece) => { const [a, b, e] = q.map(([x, v, w]) => [x! / w!, v! / w!] as const); return (b![0] - a![0]) * (e![1] - a![1]) > (b![1] - a![1]) * (e![0] - a![0]); };  // it looks at the reader
        return { picture, bright, face: box(W, H), rim: box(X, Y), sides: [side(-X, -Y, -X, Y), side(-X, Y, X, Y), side(X, Y, X, -Y)].filter(faces) };
      });
      for (const [to, l] of [[back, slabs.slice(lit + 1).toReversed()], [front, slabs.slice(0, lit).toReversed()]] as const) { hide(to, !l.length); if (to.hidden) continue; out.draw(to, l, width, height, c, slip, seed); } return slip > 0;
    },
  };
}
