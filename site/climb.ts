/** The hill climb, told by the scroll. The best machine splits into copies, the copies that lose run down, and the line of the best speed goes up to the winner. It is the same forward and backward. With less motion, or in a low window, the whole climb stands there. Without scripts the page has a drawing of it. */
import { cells } from './brand/diver.js';
import { pen } from './drips.ts';
import { part, sheet, smooth } from './print.ts';

type End = 'kept' | 'right' | 'wrong';
/** The climb and the comparison follow the scroll under this condition. In style.css it pins the climb. */
export const MOVES = matchMedia('(min-height: 620px) and (prefers-reduced-motion: no-preference)');
/** The steps of a round, as shares of its way: the copies are out, they are tested, the losers are down, and the line is up. */
const SPLIT = 0.34, TESTED = 0.48, OVER = 0.72, DOWN = 0.86, UP = 0.95;
const FLAME = '#FF7839', WHITE = '#fff', THIN = '#CAD0D3', GRAY = '#8E9194', mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** `still` says that the page stands still for the whole visit. */
export function climbing(section: HTMLElement, still: boolean): void {
  const all = (q: string) => [...section.querySelectorAll<HTMLElement>(q)], [way, stairs, number] = ['.way', '.stairs', '.height'].map((q) => section.querySelector<HTMLElement>(q)!) as [HTMLElement, HTMLElement, HTMLElement], items = all('.rounds > li'), labels = all('.stairs b');
  const rounds = JSON.parse(stairs.dataset.rounds!) as Array<Array<[number, End]>>, high = Number(stairs.dataset.high), N = rounds.length, HEAD = 0.04, TAIL = 0.12, span = (1 - HEAD - TAIL) / N;
  const to = sheet('climb-print'), layer = document.createElement('canvas'), picture = document.createElement('canvas'), x = to.getContext('2d')!, line = picture.getContext('2d')!; stairs.append(to); to.hidden = false; section.dataset.live = ''; let w = 0, h = 0, was = '', frame = 0, near = false;

  /** p: how far the climb is, 0 to 1. enter: how far the scene has come into the window. */
  const paint = (p: number, enter: number): void => {
    const X = (i: number) => Math.round(((i + 0.5) / (N + 1)) * w), Y = (v: number) => Math.round(h * (0.96 - (Math.log10(Math.max(1, v)) / high) * 0.92)), low = new Array<number>(w).fill(-1), later: Array<() => void> = []; let y = Y(1), v = 1, tip = X(0) * smooth(enter), win = 0, now = 0;
    line.clearRect(0, 0, w, h); line.fillStyle = FLAME; const bar = (a: number, b: number) => { const from = Math.round(a), to = Math.round(b); line.fillRect(from, y - 1, to - from, 3); for (let i = from; i < to; i++) low[i] = y + 2; };
    bar(0, tip);
    rounds.forEach((tries, i) => {
      const q = part(p, HEAD + i * span, HEAD + (i + 1) * span), won = tries.find((t) => t[1] === 'kept'), x0 = X(i), x1 = X(i + 1), y0 = y, v0 = v, go = smooth(part(q, TESTED, OVER)), up = won ? smooth(part(q, OVER, UP)) : 0; if (q > 0.03) now = i + 1;
      items[i + 1]!.dataset.step = String(q < 0.03 ? 0 : q < TESTED ? 1 : 2);
      if (go) { tip = mix(x0, x1, go); bar(x0, tip); }
      if (won && up) { const top = Math.round(mix(y0, Y(won[0]), up)); line.fillRect(x1 - 1, top - 1, 3, y0 - top + 3); y = top; v = up === 1 ? won[0] : Math.exp(mix(Math.log(v0), Math.log(won[0]), up)); const s = Math.round(mix(1, 4, up)); later.push(() => { x.fillStyle = FLAME; x.fillRect(x1 - s, top - s, 2 * s + 1, 2 * s + 1); }); labels[win++]?.toggleAttribute('data-on', up > 0.9); }
      if (q > 0 && q < 1) later.push(() => split(tries, q, x0, y0, x1, Y, v0));
    });
    for (; win < labels.length; win++) labels[win]!.removeAttribute('data-on'); items.forEach((li, i) => li.toggleAttribute('data-now', i === now));
    const out = smooth(part(p, 1 - TAIL, 1)); if (out) { tip = mix(X(N), w, out); bar(X(N), tip); }
    x.clearRect(0, 0, w, h); const ink = tip ? pen() : null;  // no graphics start before there is a line
    if (ink) { ink.draw(layer, picture, { width: w, height: h, live: true, only: 2, drop: h * 0.92, rest: 0.1, reach: 0.25 + 0.75 * p, bleed: 0.6, cover: 0.4, run: p * 300, stop: 1 }); x.drawImage(layer, 0, 0);
      for (let c = 0; c < w; c += 2) { const edge = low[c]!; if (edge >= 0) x.clearRect(c, edge + (edge > h * 0.9 ? 0 : Math.max(0, tip - c) * 1.5), 2, h); } }  // a line is as long as the climb has left it behind, and none hang from the ground
    x.drawImage(picture, 0, 0); for (const f of later) f(); number.textContent = `${Math.round(v).toLocaleString('en-US')}x`;
  };
  /** The best machine becomes one copy for each script. The best copy waits for the line, and the others let go. */
  const split = (tries: Array<[number, End]>, q: number, x0: number, y0: number, x1: number, Y: (v: number) => number, v0: number): void => {
    const out = smooth(part(q, 0.02, SPLIT)), gone = smooth(part(q, TESTED, OVER)), xm = Math.round(mix(x0, x1, 0.42)), losers = tries.filter((t) => t[1] !== 'kept').length, over = Math.max(0, x1 + 7 * losers + 3 - w); let k = 0;  // the last round has less room at its side
    for (const [up, end] of tries) {
      const lost = end !== 'kept', xt = x1 + (lost ? 7 + 7 * k++ - over : 0), yt = end === 'wrong' ? Y(v0 * 0.6) : Y(up), a = xm - x0, b = Math.abs(yt - y0), all = a + b + xt - xm, s0 = gone * all, s1 = out * all, cut = (from: number, to: number) => [Math.max(from, s0), Math.min(to, s1)] as const;
      x.fillStyle = end === 'wrong' ? GRAY : THIN; { const [f, t] = cut(0, a); if (t > f) x.fillRect(x0 + f, y0, t - f, 1); } { const [f, t] = cut(a, a + b), d = Math.sign(yt - y0); if (t > f) x.fillRect(xm, d > 0 ? y0 + f - a : y0 - (t - a), 1, t - f); } { const [f, t] = cut(a + b, all); if (t > f) x.fillRect(xm + f - a - b, yt, t - f, 1); }
      const [hx, hy] = s1 < a ? [x0 + s1, y0] : s1 < a + b ? [xm, y0 + Math.sign(yt - y0) * (s1 - a)] : [xm + s1 - a - b, yt]; x.fillStyle = end === 'wrong' ? GRAY : WHITE;
      if (!lost || q < TESTED) { x.fillRect(Math.round(hx) - 2, Math.round(hy) - 2, 5, 5); continue; }
      for (const [side, pace] of [[-2, 1], [0, 0.84], [2, 0.93]] as const) { const f = part(q, TESTED, DOWN) * pace * 1.2, head = Math.round(mix(yt, h, Math.min(1, f) ** 1.8)), tail = Math.round(mix(yt - 2, h, part(f, 0.42, 1.18) ** 1.8)); if (head > tail) x.fillRect(xt + side, tail, side > 1 ? 1 : 2, head - tail + 2); }
    }
  };
  const step = (): void => {
    frame = 0; const b = way.getBoundingClientRect(), tied = MOVES.matches && !still, p = tied ? part(-b.top, 0, Math.max(1, b.height - innerHeight)) : 1, enter = tied ? part(innerHeight - b.top, innerHeight * 0.35, innerHeight) : 1, key = `${p} ${enter} ${w} ${h}`; if (key === was || !w) return; was = key; paint(p, enter);
  }, draw = () => { frame ||= requestAnimationFrame(step); };  // also while it is far away, so a jump never shows an old state
  addEventListener('scroll', () => { if (near) draw(); }, { passive: true }); MOVES.addEventListener('change', draw); new IntersectionObserver((l) => { near = l.at(-1)!.isIntersecting; draw(); }, { rootMargin: '30% 0px' }).observe(section);
  new ResizeObserver(() => { const s = cells(to, stairs.clientWidth, stairs.clientHeight); w = s.width; h = s.height; for (const c of [to, picture]) { c.width = w; c.height = h; } was = ''; draw(); }).observe(stairs);
}
