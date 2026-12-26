/** Lines that run down from the computer: from its lower edge on the first screen, and from its whole screen when the system is deleted. They are pictures: nothing is announced, and the pointer goes through them. Without WebGL there are none, and the page is complete. */
import type { Sandbox } from '../web/src/sandbox.ts';
import { cells } from './brand/diver.js';
import { type Drip, drip } from './brand/drip.js';
import { hide, part, sheet, shown, smooth } from './print.ts';
let made: Drip | null | undefined, never = false; const waits: Array<() => void> = [];
/** `f` hears when the lines can be drawn: the browser builds their program beside the page, and builds it again after it has taken its graphics away. */
export const inked = (f: () => void): void => { waits.push(f); };
/** One hidden WebGL canvas draws all the lines of the computer. Until it can, there is no pen, and the page looks like one without lines. Room for a whole window is made at the start, because every larger picture makes the page wait for the graphics. */
export const pen = (): Drip | null => {
  if (made === undefined) { made = drip((works) => { never = works === false; if (!never) for (const f of waits) f(); }); const room = document.createElement('canvas'), dot = document.createElement('canvas'); dot.width = dot.height = 1; const { width, height } = cells(room, innerWidth, innerHeight); made?.draw(room, dot, { width, height, only: 2 }); }
  return made?.ready !== false ? made : null;
};
/** There is no pen yet, but it is on its way. */
export const soon = (): boolean => !pen() && !!made && !never;

export interface Point { x: number; y: number }
/** Lines stand in bands of ten cells, and drip.js gives each band its own width and length. Band 32 has a thick and long one, and that belongs under the Flame side of the computer. */
const BAND = 32.5;
/** The lower edge of the computer on the first screen. `edge` has points along it from the left, `out` says how far the lines hang (0 to 1), and `drop` how long the longest one is. `side` is the place of the Flame side when the computer rests, `top` the first row that a line can need, and `wide` and `high` the size of the scene. */
export function hanging(scene: HTMLElement): (edge: Point[], out: number, drop: number, side: number, top: number, wide: number, high: number) => void {
  const to = sheet('hang'), picture = document.createElement('canvas'), x = picture.getContext('2d')!; scene.append(to);
  return (edge, out, drop, side, top, wide, tall) => {
    const ink = out > 0.01 && pen(); hide(to, !ink); if (!ink) return;
    const px = devicePixelRatio || 1, snap = (v: number) => Math.round(v * px) / px, left = snap(side - BAND * 10 * cells(picture, 1, 1).cell), { cell: c, width, height } = cells(to, wide - left - 3, tall - top + 3); to.style.left = `${left}px`; to.style.top = `${snap(top)}px`;  // the lines keep their places while the computer turns
    const at = edge.map((p, i) => ({ x: (p.x - left) / c + (i ? (i === edge.length - 1 ? -1.5 : 0) : 1.5), y: (p.y - top) / c + 0.9 })), high = Math.floor(Math.min(...at.map((p) => p.y))) - 3, low = Math.ceil(Math.max(...at.map((p) => p.y))) + 1;
    if (picture.width !== width || picture.height !== low - high) { picture.width = width; picture.height = low - high; } x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, width, low - high); x.translate(0, -high); x.fillStyle = '#FF7839'; x.beginPath(); at.forEach((p) => x.lineTo(p.x, p.y)); at.toReversed().forEach((p) => x.lineTo(p.x, p.y - 2)); x.fill();
    ink.draw(to, picture, { width, height, at: [0, high], live: true, only: 2, drop: drop / c, rest: out, bleed: 0.8 });
  };
}

export interface Melt {
  /** Keeps the picture of now, for the moment when it is gone. */ hold(vm: Sandbox): void;
  /** The kept picture becomes a print and runs down. A few short lines stay. */ run(): void;
  /** Lines hide the screen before the machine changes it, so that nobody sees the restored one too early. */ cover(): Promise<void>;
  /** The lines go back into the picture of now. */ gather(vm: Sandbox): void;
  /** The lines let go, because the picture does not come back. */ clear(): void;
  /** The scroll shows what the two buttons do: 0 is the whole screen, and 1 the empty one. It never touches the machine, and `take` gives it the picture. */ play(out: number, take: (width: number, height: number) => HTMLCanvasElement | undefined): void;
}
/** The screen of the section where the visitor deletes the system. `below` is the first text of the next section. The lines that stay end above that, and above the buttons and the words of this section where those stand under the screen. `calm` is true for people who asked for less motion. */
export function melting(slot: HTMLElement, below: HTMLElement, calm: () => boolean): Melt {
  const LASTS = { run: 1750, gather: 440, clear: 450 }, to = sheet('melt'), layer = document.createElement('canvas'), now = { open: 0, slip: 0, melt: 0, reach: 0, fall: 0, run: 0 }; slot.append(to);
  let played = 0, kept: HTMLCanvasElement | undefined, going: keyof typeof LASTS | '' = '', hang = 0, loose = 0, began = 0, from = { ...now }, frame = 0, size = { w: 0, h: 0, width: 0, height: 0, drop: 0, short: 0 };  // hang and loose: how long the short lines are, and how far they have let go
  const measure = () => { const s = slot.getBoundingClientRect(), gap = below.getBoundingClientRect().top - s.bottom, near = Math.min(gap - 28, ...[...slot.closest('section')!.querySelectorAll('button, .result')].map((e) => e.getBoundingClientRect()).filter((b) => b.top > s.bottom - 2 && b.left < s.right && b.right > s.left).map((b) => b.top - s.bottom - 4)), tail = Math.min(900, gap + (innerWidth < 700 ? 330 : 420)), one = cells(layer, 1, 1).cell, w = 2 * Math.ceil(s.width / one / 2), { cell: c, width, height } = cells(to, w * one, s.height + tail), h = Math.ceil(s.height / c); size = { w, h, width, height, drop: tail / c, short: Math.max(0, Math.min(230, near)) / c }; };  // a line is two cells wide, so the width is even
  const take = (vm: Sandbox) => { measure(); kept = shown(vm, size.w, size.h) ?? kept; };
  const paint = () => {
    const ink = kept && (going || hang || played || now.open) ? pen() : null, { w, h, width, height } = size, all = { width, height, size: [w, h] as [number, number], tone: 1 as const }; hide(to, !ink); if (!ink || !kept) return;
    if (to.width !== width || to.height !== height) { to.width = width; to.height = height; } const x = to.getContext('2d')!; x.clearRect(0, 0, width, height);
    if (hang) { ink.draw(layer, kept, { ...all, only: 2, drop: size.short, rest: hang, fall: loose, bleed: 0.75 }); x.drawImage(layer, 0, 0); if (!now.open && !now.reach) x.clearRect(0, 0, width, h); }  // at rest they start at the frame, and not on the screen
    if (now.open || now.reach) { ink.draw(layer, kept, { ...all, ...now, drop: size.drop, rest: 0, bleed: 0.6, cover: 0.9, heat: 0.22, seed: 3 }); x.drawImage(layer, 0, 0); }
  };
  /** The end of a movement: only the short lines are left, or nothing. The window can have another size than at the start of it. */
  const rest = () => { measure(); hang = going === 'run' ? 1 : 0; loose = 0; going = ''; Object.assign(now, { open: 0, slip: 0, melt: 0, reach: 0, fall: 0 }); };
  const tick = (t: number) => {
    frame = 0; began ||= t; const ms = t - began;
    if (going && (calm() || ms >= LASTS[going])) rest();
    else if (going === 'run') { hang = smooth(part(ms, 200, 900)); now.open = part(ms, 0, 170); now.slip = 1 - part(ms, 0, 280); now.melt = smooth(part(ms, 150, 1050)); now.reach = smooth(part(ms, 150, 1350)); now.fall = part(ms, 900, 1750) ** 1.7; now.run = ms / 7; }
    else if (going === 'gather') { now.fall = from.fall * (1 - part(ms, 0, 90)); now.melt = from.melt * (1 - smooth(part(ms, 0, 350))); now.reach = from.reach * (1 - smooth(part(ms, 0, 320))); now.open = 1 - part(ms, 340, 440); now.run = from.run - ms / 4; }
    else { loose = part(ms, 0, 450) ** 1.5; now.fall = Math.max(from.fall, loose); now.open = from.open * (1 - part(ms, 0, 120)); }
    paint(); if (going) frame = requestAnimationFrame(tick);
  };
  /** With less motion, and where nobody can see it, there is only the end of the movement. */
  const plain = () => { const s = slot.getBoundingClientRect(); return calm() || document.hidden || s.bottom < 0 || s.top > innerHeight || !pen(); }, go = (what: keyof typeof LASTS) => { going = what; from = { ...now }; began = 0; if (plain()) rest(); else frame ||= requestAnimationFrame(tick); paint(); }, whole = { open: 1, slip: 0, melt: 1, reach: 0.5, fall: 0, run: 250 };
  new ResizeObserver(() => { if (hang && !going) { measure(); paint(); } }).observe(slot); inked(() => { if (hang && !going) paint(); });
  return {
    hold(vm) { this.play(0, () => undefined); take(vm); }, run() { if (kept) { measure(); go('run'); } },
    async cover() {
      if (!kept || (!hang && !going) || plain() || (going && now.open === 1 && !now.fall)) return;  // while the print is whole, it hides the screen already
      cancelAnimationFrame(frame); frame = 0; going = ''; Object.assign(now, whole); paint(); await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), new Promise((r) => setTimeout(r, 120))]);
    },
    gather(vm) { if (!hang && !going && !now.open) return; if (!going) Object.assign(now, whole); hang = 0; take(vm); go('gather'); },
    clear() { if (hang || now.open || going === 'run') go('clear'); },
    play(out, take) {
      if (going || hang || (!out && !played)) return; if (!out) { played = 0; Object.assign(now, { open: 0, slip: 0, melt: 0, reach: 0, fall: 0 }); slot.removeAttribute('data-away'); paint(); return; }
      if (!played) { const s = slot.getBoundingClientRect(), { cell: c, height } = (measure(), cells(to, size.w * cells(layer, 1, 1).cell, innerHeight - s.top + 60)); size.height = height; size.drop = height - size.h; kept = take(size.w, size.h); size.short = c; } if (!kept || !pen() || out === played) return; played = out;  // where the scroll only rests on the empty screen, the picture stays
      now.open = part(out, 0, 0.12); now.slip = 1 - part(out, 0, 0.3); now.melt = smooth(part(out, 0.1, 0.72)); now.reach = smooth(part(out, 0.12, 0.8)); now.fall = part(out, 0.6, 1) ** 1.6; now.run = out * 250; slot.toggleAttribute('data-away', now.open === 1); paint();
    },
  };
}
