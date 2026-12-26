/** What happens in the scenes that hold. The scroll tells each of them, forward and backward. */
import { cells } from './brand/diver.js';
import { letters, type Lines } from './brand/drip.js';
import { hold, MOVES } from './brand/scene.js';
import { inked, pen } from './drips.ts';
import { hide, part, say, sheet, smooth } from './print.ts';

const all = (e: Element, q: string) => [...e.querySelectorAll<HTMLElement>(q)], one = (e: Element, q: string) => e.querySelector<HTMLElement>(q)!;

/** The line types itself in half a second as soon as it can be seen. Every tool can be read from the start. The scroll marks one group after the other, and then the three facts under them. In a narrow window the tools are taller than the window and do not hold, so each part has its moment when it comes in. */
export function adding(section: HTMLElement, still: boolean): void {
  const typed = one(section, '.typed'), n = typed.textContent!.length, lit = all(section, '.kit > div, .notes > li'), phone = matchMedia('(max-width: 1080px), (max-aspect-ratio: 1/1)'), moves = () => !still && MOVES.matches && phone.matches, type = (k: number) => { typed.style.setProperty('--n', String(k)); typed.toggleAttribute('data-typing', k < n); }; let frame = 0;
  if (!still && MOVES.matches) { type(0); new IntersectionObserver((l, o) => { if (!l.at(-1)!.isIntersecting) return; o.disconnect(); const from = performance.now(), go = (now: number): void => { const k = Math.min(n, Math.max(0, Math.round(((now - from) / 550) * n))); type(k); if (k < n) requestAnimationFrame(go); }; requestAnimationFrame(go); }, { threshold: 0.6 }).observe(typed.closest('.line')!); }
  const pass = () => { frame = 0; if (moves()) for (const e of lit) e.toggleAttribute('data-on', e.getBoundingClientRect().top / innerHeight < 0.72); };
  hold(one(section, '.hold'), (p) => { if (moves()) pass(); else lit.forEach((e, i) => { e.toggleAttribute('data-on', p >= 0.05 + i * 0.09); }); }, { still, pace: 1.2, own: 3.5, stops: [0.66] });
  addEventListener('scroll', () => { if (moves()) frame ||= requestAnimationFrame(pass); }, { passive: true });
}

/** The slow script, and two ideas for it. First the list goes through the script, and what was there before lets go. The clock stops and runs down. Then the computer becomes two copies, and each has its idea and its time. */
export function trying(section: HTMLElement, still: boolean): void {
  const lines = all(section, '.list li'), time = one(section, '.huge b'), whole = Number(time.dataset.s), pour = still ? undefined : pouring(one(section, '.pin'), one(section, '.huge'), { bleed: 0.7, cover: 0.6 });
  hold(one(section, '.hold'), (v) => {
    const p = part(v, 0, 0.88), q = part(p, 0.02, 0.25), at = q * (lines.length + 0.6), says = (q * whole).toFixed(1); lines.forEach((l, i) => { l.dataset.at = at >= i + 1.15 ? 'past' : at > i ? 'now' : ''; });
    say(time, says); section.dataset.beat = String(p < 0.46 ? 1 : p < 0.57 ? 2 : p < 0.69 ? 3 : 4); pour?.(q === 1 && p < 0.46 ? part(p, 0.28, 0.39) : 0, p * 1200, part(p, 0.37, 0.45) ** 1.4);  // the drops are gone before the two ideas come
  }, { still, pace: 1.2, own: 6, stops: [0.24, 0.64] });
}

/** The time before and after, drawn to one scale: each square stands for the time that the script needs now. */
export function weighing(section: HTMLElement, still: boolean): void {
  const [was, now] = all(section, '.won canvas') as HTMLCanvasElement[], N = Number(was!.dataset.n), COLUMNS = 13; let p = 1, drawn = '';
  const draw = (): void => {
    const n = Math.round(part(p, 0.04, 0.6) * N), px = Math.min(3, devicePixelRatio || 1), cell = Math.floor((was!.clientWidth * px) / COLUMNS), gap = Math.max(2, Math.round(cell * 0.14)); if (cell < 4 || drawn === `${n} ${cell} ${gap}`) return; drawn = `${n} ${cell} ${gap}`;
    for (const [c, all, full, ink] of [[was!, N, n, '#fff'], [now!, 1, 1, '#FF7839']] as const) { c.width = cell * Math.min(COLUMNS, all); c.height = cell * Math.ceil(all / COLUMNS); const x = c.getContext('2d')!; for (let i = 0; i < all; i++) { x.fillStyle = i < full ? ink : '#22282D'; x.fillRect((i % COLUMNS) * cell, Math.floor(i / COLUMNS) * cell, cell - gap, cell - gap); } }
  };
  hold(one(section, '.hold'), (v) => { p = v; draw(); }, { still, pace: 1, own: 3, stops: [0.6] }); new ResizeObserver(() => requestAnimationFrame(draw)).observe(was!);  // it gets its height from what is drawn, so not in the same moment
}

/** The lower edge of a coloured block runs down into what comes next, and stops above its first words. */
export function dripping(section: HTMLElement, colour: string, words: HTMLElement): void {
  const to = sheet('drop'), strip = document.createElement('canvas'), x = strip.getContext('2d')!; let size = { width: 0, height: 0 }, near = false, frame = 0, drawn = ''; section.append(to);
  const step = (): void => { frame = 0; const s = part(innerHeight - section.getBoundingClientRect().bottom, -40, innerHeight * 0.75), ink = s > 0 && size.width > 9 && pen(), now = `${s} ${size.width} ${size.height}`; hide(to, !ink); if (ink && drawn !== now) ink.draw(to, strip, { ...size, at: [0, -2], drop: size.height, reach: smooth(s), rest: 0.03, bleed: 0.42, cover: 0.3, only: 2, seed: 5, run: s * 200 }); drawn = ink ? now : ''; }, draw = () => { frame ||= requestAnimationFrame(step); };
  addEventListener('scroll', () => { if (near) draw(); }, { passive: true }); new IntersectionObserver((l) => { near = l.at(-1)!.isIntersecting; draw(); }, { rootMargin: '60px 0px 60% 0px' }).observe(section);
  new ResizeObserver(() => { const { width, height } = cells(to, section.clientWidth, Math.max(24, Math.min(420, innerHeight * 0.5, words.getBoundingClientRect().top - section.getBoundingClientRect().bottom - 14))); to.style.width = `${section.clientWidth}px`; size = { width, height }; strip.width = width; strip.height = 3; x.fillStyle = colour; x.fillRect(0, 0, width, 3); draw(); }).observe(section); inked(draw);
}

/** Lines run down from the feet of large letters and over what is below them. */
export function pouring(scene: HTMLElement, name: HTMLElement, look: Lines = {}): (reach: number, run: number, fall?: number) => void {
  const to = sheet('pour'); let picture: HTMLCanvasElement | undefined, drop = 0, last: [number, number, number] = [0, 0, 0]; scene.append(to); new ResizeObserver(() => { picture = undefined; }).observe(scene);
  const show = (reach: number, run: number, fall = 0): void => {
    last = [reach, run, fall]; const ink = reach > 0 && fall < 1 && pen(); hide(to, !ink); if (!ink) return;
    if (!picture) { const { cell } = cells(to, scene.clientWidth, scene.clientHeight); to.style.width = `${scene.clientWidth}px`; picture = letters(name, to, cell, { foot: 0.07 }); drop = Math.round((to.getBoundingClientRect().bottom - name.getBoundingClientRect().bottom) / cell); }
    ink.draw(to, picture, { width: picture.width, height: picture.height, drop, bleed: 0.5, cover: 0.45, rest: 0, only: 2, ...look, reach: smooth(reach), run, fall });
  }; inked(() => show(...last)); return show;
}
