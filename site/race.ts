/** The comparison of agents, told by the scroll. One clock moves over all tries, and each try lands at the second when it was done. With less motion, in a low window and without scripts, all of them stand in their places. */
import { MOVES } from './climb.ts';
import { part } from './print.ts';

export function racing(table: HTMLElement, still: boolean): void {
  const lanes = [...table.querySelectorAll<HTMLElement>('.tries')], tries = lanes.map((l) => [...l.querySelectorAll<HTMLElement>('i')]), clock = table.querySelector<HTMLElement>('.clock')!, says = clock.querySelector('b')!, last = Number(table.dataset.last), firsts = tries.map((l) => Math.min(...l.map((e) => Number(e.dataset.at))) / last); let was = -1, frame = 0, near = false, rows: number[] = []; table.dataset.live = '';
  const step = (): void => {
    frame = 0; const b = table.getBoundingClientRect(), H = innerHeight, to = b.height > H * 0.75 ? 0 : Math.max(H * 0.12, H * 0.46 - b.height / 2), from = Math.max(to + 120, Math.min(H * 0.82, ...rows.map((at, i) => (H - 30 - at - to * firsts[i]!) / (1 - firsts[i]!)))), t =  // a row is in the window when its first try lands
      still || !MOVES.matches ? last : part(from - b.top, 0, from - to) * last; if (t === was) return; was = t;
    const lane = lanes[0]!.getBoundingClientRect(), s = Math.round(t); clock.style.transform = `translateX(${lane.left - b.left + (t / last) * lane.width}px)`; clock.toggleAttribute('data-late', t > last * (innerWidth < 760 ? 0.55 : 0.8)); table.toggleAttribute('data-running', t > 0 && t < last); table.style.setProperty('--now', `${(t / last) * 100}%`); says.textContent = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
    tries.forEach((l, i) => { let done = true; for (const e of l) { const on = t >= Number(e.dataset.at); e.toggleAttribute('data-on', on); done &&= on; } lanes[i]!.closest('li')!.toggleAttribute('data-done', done); });
  }, draw = () => { frame ||= requestAnimationFrame(step); };  // also while it is far away, so a jump never shows an old state
  addEventListener('scroll', () => { if (near) draw(); }, { passive: true }); addEventListener('resize', draw); MOVES.addEventListener('change', draw); new IntersectionObserver((l) => { near = l.at(-1)!.isIntersecting; draw(); }, { rootMargin: '20% 0px' }).observe(table); new ResizeObserver(() => { const top = table.getBoundingClientRect().top; rows = lanes.map((l) => { const b = l.getBoundingClientRect(); return b.top + b.height / 2 - top; }); was = -1; draw(); }).observe(table);
}
