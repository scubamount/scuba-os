/** The closed computer in dots: its screen while it does not run, and its lower side. The first screen needs this before anything else, so the print is made without WebGL. Only the lines into which it falls apart need that. Nothing here is announced, and the pointer goes through it. */
import { cells } from './brand/diver.js';
import { inked, pen, soon } from './drips.ts';
import { blank, hide, lifted, light, part, sheet, smooth } from './print.ts';

/** Three corners of a flat face: upper left, upper right and lower left. Each is x and y in CSS pixels, times w, and w. */
export type Face = [number[], number[], number[]];
type Nine = [number, number, number, number, number, number, number, number, number];
/** A face on the dots of the page: what takes a dot back to its place on the face, the four corners, and the length of two sides in dots. */
interface Flat { back: Nine; x: number[]; y: number[]; wide: number; high: number }
/** The colour of one dot, at u and v from 0 to 1 on the face, or 0 for nothing. `order` says how early this dot comes when a tone fills up, and i and j are its place on the page. */
type Tone = (u: number, v: number, order: number, i: number, j: number) => number;
const INK = 0xff0d0b08, WHITE = 0xffffffff, FLAME = 0xff3978ff;  // alpha, blue, green, red
/** The order in which the 64 dots of a block come, from 2 to 254. */
const ORDER = Uint8Array.from({ length: 64 }, (_, i) => { const y = i >> 3, x = (i & 7) ^ y; return 4 * (((x & 1) << 5) | ((y & 1) << 4) | (((x >> 1) & 1) << 3) | (((y >> 1) & 1) << 2) | (((x >> 2) & 1) << 1) | ((y >> 2) & 1)) + 2; });
const hash = (a: number, b: number) => { const v = Math.sin(a * 41.3 + b * 289.1) * 43758.5453; return v - Math.floor(v); };

/** `c` is the size of a dot in CSS pixels. */
function flat([p, q, r]: Face, c: number): Flat {
  const [a, b, e, d, g, h, k, l, m] = [0, 1, 2].flatMap((i) => [q[i]! - p[i]!, r[i]! - p[i]!, p[i]!]) as Nine, at = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => { const w = (k * u! + l * v! + m) * c; return [(a * u! + b * v! + e) / w, (d * u! + g * v! + h) / w] as const; }), far = (i: number) => Math.hypot(at[i]![0] - at[0]![0], at[i]![1] - at[0]![1]);
  return { back: [g * m - h * l, e * l - b * m, b * h - e * g, h * k - d * m, a * m - e * k, e * d - a * h, d * l - g * k, b * k - a * l, a * g - b * d], x: at.map((v) => v[0]), y: at.map((v) => v[1]), wide: far(1), high: far(2) };
}
/** Prints faces, one sample for each dot of the page. */
function print(faces: Array<[Flat, Tone]>, c: number, width: number, height: number): { picture: ImageData; x: number; y: number } | undefined {
  const x = faces.flatMap(([f]) => f.x), y = faces.flatMap(([f]) => f.y), x0 = Math.max(0, Math.floor(Math.min(...x))), y0 = Math.max(0, Math.floor(Math.min(...y))), W = Math.min(width, Math.ceil(Math.max(...x))) - x0, H = Math.min(height, Math.ceil(Math.max(...y))) - y0; if (!(W > 0 && H > 0)) return undefined;
  const picture = new ImageData(W, H), px = new Uint32Array(picture.data.buffer);
  for (const [{ back: [a, b, e, d, g, h, k, l, m] }, tone] of faces) for (let j = y0; j < y0 + H; j++) { const Y = (j + 0.5) * c; for (let i = x0; i < x0 + W; i++) { const X = (i + 0.5) * c, w = k * X + l * Y + m, u = (a * X + b * Y + e) / w, v = (d * X + g * Y + h) / w; if (u >= 0 && v >= 0 && u < 1 && v < 1) { const t = tone(u, v, ORDER[((j & 7) << 3) | (i & 7)]!, i, j); if (t) px[(j - y0) * W + i - x0] = t; } } }
  return { picture, x: x0, y: y0 };
}
interface Samples { width: number; height: number; /** For the print that falls: soft, so that its lines keep their colour. */ soft: Uint8Array; /** For the print at rest: small things such as rows of text stand out from what is around them. 256 more is Flame, where the desktop marks the active window. */ sharp: Uint16Array }
/** What a picture shows, one tone from 0 to 255 for each dot. */
function samples(from: HTMLImageElement, width: number, height: number): Samples {
  const x = blank(width, height)[1]; x.imageSmoothingQuality = 'high'; x.drawImage(from, 0, 0, width, height); const d = x.getImageData(0, 0, width, height).data, soft = new Uint8Array(width * height), sharp = new Uint16Array(width * height), l = Float32Array.from(soft, (_, i) => light(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!) / 255);
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) { const n = j * width + i, v = l[n]!, t = lifted(v, j, height), s = smooth(part(v, 0.4, 0.9)); let near = 0; for (let y = -1; y < 2; y++) for (let k = -1; k < 2; k++) near += l[Math.min(height - 1, Math.max(0, j + y)) * width + Math.min(width - 1, Math.max(0, i + k))]! / 9; soft[n] = Math.round(255 * t); sharp[n] = Math.round(255 * Math.min(1, Math.max(0, t * (1 - s) + v * s + 1.6 * (v - near)))) + (d[n * 4 + 1]! - d[n * 4]! > 50 ? 256 : 0); }
  return { width, height, soft, sharp };
}

export interface Dots {
  /** The computer is ready, so the print goes and the true screen stands there. Or it has stopped, and the print comes back. */ turn(runs: boolean): void;
  /** `under` is the lower side, `share` how much of the print is left while the computer opens, and `room` how far lines can fall under the screen. Without room the print opens in blocks. `wide` and `high` are the size of the host, if the caller knows it. True while something still moves. */ draw(screen: Face, now: number, under?: Face, share?: number, room?: number, wide?: number, high?: number): boolean;
  /** The print covers the whole screen. */ whole(): boolean;
}
/** `poster` is the picture that prints. `put` places a picture on the page, `calm` says that nobody can or wants to see the change, and `again` asks for the next picture. */
export function dots(host: HTMLElement, put: (print: HTMLCanvasElement) => void, poster: HTMLImageElement, calm: () => boolean, again: () => void): Dots | undefined {
  // Some browsers answer with noise when a page reads a canvas back. An empty canvas reads as zeros, or the picture stays as it is.
  if (blank(8, 8)[1].getImageData(0, 0, 8, 8).data.some(Boolean)) return undefined;
  const to = sheet('dots'), over = sheet('dots'), x = to.getContext('2d')!, kept = document.createElement('canvas'); put(over); put(to); if (!poster.complete || !poster.naturalWidth) poster.addEventListener('load', again, { once: true });  // a picture that is half there has its size already
  let off = true, waits = false, since = -1e9, seed = 1, whole = false, of: Samples = { width: 0, height: 0, soft: new Uint8Array(0), sharp: new Uint16Array(0) };
  const spot = (u: number, v: number) => Math.floor(v * of.height) * of.width + Math.floor(u * of.width);
  /** The print falls apart into lines, and behind them is the true screen. */
  const fall = (ink: NonNullable<ReturnType<typeof pen>>, f: Flat, ms: number, c: number, width: number, height: number, share: number, room: number) => {
    const p = print([[f, (u, v) => { const s = of.soft[spot(u, v)]!; return (0xff000000 | (s << 16) | (s << 8) | s) >>> 0; }]], c, width, height); if (!p) return; kept.width = p.picture.width; kept.height = p.picture.height; kept.getContext('2d')!.putImageData(p.picture, 0, 0);
    const end = Math.min(height, Math.ceil(Math.max(...f.y) + room / c)); cells(over, width * c, end * c); ink.draw(over, kept, { width, height: end, at: [p.x, p.y], size: [kept.width, kept.height], live: true, tone: 1, heat: 0.22, slip: Math.max(0, 1 - ms / 280), seed: 3, melt: smooth(part(ms, 60, 760)), reach: smooth(part(ms, 60, 900)), fall: Math.max(1 - share, part(ms, 520, 1300) ** 1.6), run: ms / 7, drop: room / c, rest: 0, bleed: 0.6, cover: 0.9 });
    const o = over.getContext('2d')!, [x0, x1, x2, x3] = f.x as [number, number, number, number], [y0, y1, y2, y3] = f.y as [number, number, number, number], top = (i: number) => (i < x0 ? y0 + ((y2 - y0) * (x0 - i)) / (x0 - x2) : i > x1 ? y1 + ((y3 - y1) * (i - x1)) / (x3 - x1) : y0 + ((y1 - y0) * (i - x0)) / (x1 - x0)); for (let i = Math.floor(Math.min(...f.x)); i < Math.max(...f.x); i++) o.clearRect(i, 0, 1, Math.max(0, Math.ceil(top(i))));  // no line starts above the screen
  };
  /** The print stays whole until the lines can be drawn, but no longer than a moment. */
  const begin = () => { if (!waits) return; waits = false; since = calm() ? -1e9 : performance.now(); again(); }; inked(begin);
  return {
    turn(runs) { if (off === !runs) return; off = !runs; seed += 1.7; waits = runs && !calm() && soon(); if (waits) { setTimeout(begin, 600); return; } since = calm() ? -1e9 : performance.now(); again(); }, whole: () => whole,
    draw(screen, now, under, share = 1, room = 0, wide = host.clientWidth, high = host.clientHeight) {
      const ms = now - since, rests = off || waits, more = ms < (room > 0 ? 1300 : 450), ink = !rests && room > 0 && more ? pen() : null, left = Math.min(share, rests ? part(ms, 0, 170) : ink ? 1 : 1 - part(ms, 280, 450)), shows = left > 0 && poster.complete && poster.naturalWidth > 0;
      whole = rests && shows && left === 1; hide(over, !ink || !shows); hide(to, !shows && !under); if (to.hidden) return more;
      const { cell: c, width, height } = cells(to, wide, high), f = flat(screen, c), w = Math.round(f.wide), h = Math.round(f.high), faces: Array<[Flat, Tone]> = []; if (shows && w && h && (Math.abs(w - of.width) > w / 12 || Math.abs(h - of.height) > h / 12)) of = samples(poster, w, h);
      if (shows && !ink) {  // rows of the picture slip once, and blocks of it open
        const slip = Math.max(0, 1 - ms / 280); let last = -1, move = 1; faces.push([f, (u, v, order, i, j) => { if (left < 1 && hash(Math.floor(i / 24) + 3, Math.floor(j / 24) + 3) > left) return 0; if (j !== last) { const row = Math.floor(j / 13); last = j; move = slip && hash(row, seed) > 0.45 ? 1 + (hash(seed, row) - 0.5) * slip * 0.27 : 1; } const s = of.sharp[spot((u + move) % 1, v)]!; return s > 255 ? (s > 456 ? WHITE : FLAME) : s > order ? WHITE : INK; }]);
      }
      if (under) faces.push([flat(under, c), (u, v, order) => (u > 0.98 || (0.62 - 0.5 * v) * 255 > order ? FLAME : INK)]);  // dark at the back, and Flame where it meets the side
      const p = print(faces, c, width, height); if (to.width !== width || to.height !== height) { to.width = width; to.height = height; } else x.clearRect(0, 0, width, height); if (p) x.putImageData(p.picture, p.x, p.y);
      if (ink && shows) fall(ink, f, ms, c, width, height, share, room); return more;
    },
  };
}
