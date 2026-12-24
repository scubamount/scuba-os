/** Real sessions of an agent, told by the scroll. The scene holds while they play one after the other: the request, each step with what the agent sees, and the answer. A session has a share of the way for each of its steps. Where nothing holds, the visitor picks a session, and all of its steps stand there. */
import { hold as holding, MOVES } from './brand/scene.js';
import { part } from './print.ts';

export function sessions(section: HTMLElement, still: boolean): { visit(id: string, add?: boolean): void; has(id: string): boolean } {
  const all = <T extends Element = HTMLElement>(q: string, e: Element = section) => [...e.querySelectorAll<T>(q)], hold = section.querySelector<HTMLElement>('.hold')!, jobs = all('.job'), tabs = all<HTMLButtonElement>('[data-tab]'), row = section.querySelector<HTMLElement>('.jobs')!, steps = jobs.map((j) => all<HTMLButtonElement>('.calls button', j)), panes = jobs.map((j) => all('.back', j));
  const beats = steps.map((s) => s.length + 5), total = beats.reduce((a, b) => a + b), starts = beats.map((_, i) => beats.slice(0, i).reduce((a, b) => a + b, 0)), id = (j: number) => jobs[j]!.dataset.job!; let job = -1, beat = -1, pressed = -1;  // before the first step stands the request, and the answer stays four times as long as a step
  const moves = () => !still && MOVES.matches; for (const s of steps.flat()) s.dataset.at = '';  // no step shows before its turn
  const show = (j: number, b: number): void => {
    if (j !== job) { jobs.forEach((x, k) => { x.toggleAttribute('data-on', k === j); }); tabs.forEach((t, k) => { t.setAttribute('aria-pressed', String(k === j)); }); for (const k of [j, j + 1, j - 1]) for (const i of jobs[k]?.querySelectorAll('img') ?? []) i.loading = 'eager'; if (row.scrollWidth > row.clientWidth) row.scrollTo({ left: tabs[j]!.offsetLeft - 20, behavior: moves() ? 'smooth' : 'auto' }); }
    if (j === job && b === beat) return; job = j; beat = b; const n = steps[j]!.length;
    steps[j]!.forEach((s, i) => { s.dataset.at = b > i + 1 ? 'past' : b === i + 1 ? 'now' : ''; if (b === i + 1) s.setAttribute('aria-current', 'step'); else s.removeAttribute('aria-current'); }); jobs[j]!.dataset.beat = b < 1 ? 'ask' : b > n ? 'tell' : 'do';
    const from = panes[j]!.findLastIndex((e) => Number(e.dataset.from) <= b); panes[j]!.forEach((e, i) => { e.toggleAttribute('data-on', i === Math.max(0, from)); });
  };
  const now = holding(hold, (p) => {
    if (!moves()) { show(Math.max(0, job), 99); return; } const x = Math.min(part(p, 0, 0.97) * total, total - 0.001), j = starts.findLastIndex((s) => s <= x); show(j, Math.floor(x - starts[j]!)); tabs.forEach((t, k) => { t.style.setProperty('--done', String(part(x, starts[k]!, starts[k]! + beats[k]!))); });
  }, { still, pace: 3, own: total * 0.95, stops: () => (scrollY === pressed ? [] : starts.map((s, j) => ((s + steps[j]!.length + 2) / total) * 0.97)) });  // when the scroll rests, a session plays on to its answer, about a second for each step. A step that somebody pressed stays
  /** Goes to a place in a session. Where the scene holds, each place has its own place on the page, counted like in brand/scene.js. */
  const go = (j: number, b: number): void => { if (!moves()) { show(j, b || 99); return; } const pin = hold.querySelector<HTMLElement>('.pin')!, over = Math.min(0, parseFloat(getComputedStyle(hold).marginBottom) || 0); scrollTo({ top: hold.getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(pin).top) || 0) + ((starts[j]! + b + 0.35) / total) * 0.97 * (hold.offsetHeight - pin.offsetHeight + over - (over && innerHeight * 0.4)), behavior: 'instant' }); pressed = b ? scrollY : -1; now(); }, named = (j: number, add = false) => history[add ? 'pushState' : 'replaceState']({ here: true }, '', `#demo-${id(j)}`);  // main.ts reads the mark
  tabs.forEach((t, j) => { t.onclick = () => { go(j, 0); named(j); }; }); steps.forEach((s, j) => { s.forEach((b, i) => { b.onclick = () => go(j, i + 1); b.onfocus = () => { if (moves() && b.dataset.at !== 'now' && b.matches(':focus-visible')) go(j, i + 1); }; }); });  // with the keyboard, the session goes to the step that has the focus
  const at = (name: string) => jobs.findIndex((x) => x.dataset.job === name);
  return { has: (name) => at(name) >= 0, visit(name, add) { const j = at(name); named(j, add); if (!moves()) hold.scrollIntoView(); go(j, 0); tabs[j]!.focus({ preventScroll: true }); } };
}
