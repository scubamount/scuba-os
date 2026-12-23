/** The comparison of agents, told by the scroll. One clock moves over all tries, and each try lands at the second when it was done. With less motion, in a low window and without scripts, all of them stand in their places. */
import { MOVES } from './climb.ts';
import { part } from './print.ts';

export function racing(table: HTMLElement, still: boolean): void {
  const lanes = [...table.querySelectorAll<HTMLElement>('.tries')], tries = lanes.map((l) => [...l.querySelectorAll<HTMLElement>('i')]), clock = table.querySelector<HTMLElement>('.clock')!, says = clock.querySelector('b')!, last = Number(table.dataset.last); let was = -1, frame = 0, near = false; table.dataset.live = '';
  const step = (): void => {
    frame = 0; const b = table.getBoundingClientRect(), from = innerHeight * 0.82, to = Math.max(innerHeight * 0.12, innerHeight * 0.46 - b.height / 2), t = still || !MOVES.matches ? last : part(from - b.top, 0, from - to) * last; if (t === was) return; was = t;
    const lane = lanes[0]!.getBoundingClientRect(), s = Math.round(t); clock.style.transform = `translateX(${lane.left - b.left + (t / last) * lane.width}px)`; clock.toggleAttribute('data-late', t > last * (innerWidth < 760 ? 0.55 : 0.8)); table.toggleAttribute('data-running', t > 0 && t < last); table.style.setProperty('--now', `${(t / last) * 100}%`); says.textContent = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
    tries.forEach((l, i) => { let done = true; for (const e of l) { const on = t >= Number(e.dataset.at); e.toggleAttribute('data-on', on); done &&= on; } lanes[i]!.closest('li')!.toggleAttribute('data-done', done); });
  }, wake = () => { if (near) frame ||= requestAnimationFrame(step); };
  addEventListener('scroll', wake, { passive: true }); addEventListener('resize', wake); MOVES.addEventListener('change', wake); new IntersectionObserver((l) => { near = l.at(-1)!.isIntersecting; wake(); }, { rootMargin: '20% 0px' }).observe(table); new ResizeObserver(() => { was = -1; wake(); }).observe(table);
}
