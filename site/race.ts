/** The comparison of agents, told by the scroll. The scene holds while one clock moves over all tries, and each try lands at the second when it was done. With less motion, in a low window and without scripts, all of them stand in their places. */
import { hold } from './brand/scene.js';
import { part, say } from './print.ts';

export function racing(section: HTMLElement, still: boolean): void {
  const table = section.querySelector<HTMLElement>('.race')!, lanes = [...table.querySelectorAll<HTMLElement>('.tries')], tries = lanes.map((l) => [...l.querySelectorAll<HTMLElement>('i')]), clock = table.querySelector<HTMLElement>('.clock')!, says = clock.querySelector('b')!, last = Number(table.dataset.last); table.dataset.live = '';
  hold(section.querySelector<HTMLElement>('.hold')!, (p, enter) => {
    const t = (0.14 * part(enter, 0.45, 1) + 0.86 * part(p, 0, 0.66)) * last, lane = lanes[0]!.getBoundingClientRect(), s = Math.round(t);  // it starts while the scene comes up, so nobody finds an empty table, and the result stays for a while
    clock.style.transform = `translateX(${lane.left - table.getBoundingClientRect().left + (t / last) * lane.width}px)`; clock.toggleAttribute('data-late', t > last * (innerWidth < 760 ? 0.55 : 0.8)); table.toggleAttribute('data-running', t > 0 && t < last); for (const l of lanes) l.style.setProperty('--now', `${(t / last) * 100}%`); say(says, s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`);
    tries.forEach((l, i) => { let done = true; for (const e of l) { const on = t >= Number(e.dataset.at); e.toggleAttribute('data-on', on); done &&= on; } lanes[i]!.closest('li')!.toggleAttribute('data-done', done); });
  }, { still, pace: 1.5, own: 5, stops: [0.68] });
}
