/** The hill climb, told by the scroll. The best machine splits into copies, the copies that lose run down, and the line of the best speed goes up to the winner. It is the same forward and backward. With less motion, or in a low window, the whole climb stands there. Without scripts the page has a drawing of it. */
import { cells } from './brand/diver.js';
import { pen } from './drips.ts';
import { hold, MOVES } from './brand/scene.js';
import { part, sheet, smooth } from './print.ts';

type End = 'kept' | 'right' | 'wrong';
/** The steps of a round, as shares of its way: the copies are out, they are tested, the losers are down, and the line is up. */
const SPLIT = 0.34, TESTED = 0.48, OVER = 0.72, DOWN = 0.86, UP = 0.95;
/** What the scroll shows, in windows: the headline stands there with its text, comes down to its place beside the rounds, and is read there. Then each round has its time, and at the end the result stands. The style sheet gives the scene its height. */
const READ = 0.55, GLIDE = 0.6, SEEN = 0.25, ROUND = 0.75, LAST = 1;
const FLAME = '#FF7839', WHITE = '#fff', THIN = '#CAD0D3', GRAY = '#8E9194', mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** The headline of the climb. It stands large over the empty chart, with its text. Then both come down to a small place beside the rounds, and there the text says what happens in each round, sentence by sentence. What a screen reader reads is the text of the page, and that never changes. */
function telling(way: HTMLElement): { lay: () => number; tell: (down: number, step: number, q: number) => void } {
  const one = (q: string) => way.querySelector<HTMLElement>(q)!, told = one('.told'), head = one('h2'), sure = one('.sure'), lead = one('.lead'), rule = one('.rule'), stairs = one('.stairs'), from = one('.stairs .from'), story = document.createElement('div'), lines = [...head.children] as HTMLElement[];
  const px = (e: Element, k: 'fontSize' | 'lineHeight' | 'paddingLeft') => Number.parseFloat(getComputedStyle(e)[k]), holds = () => MOVES.matches && !document.documentElement.classList.contains('still'), move = (e: HTMLElement, at?: [number, number, number]) => { e.style.transform = at ? `translate(${at[0].toFixed(1)}px, ${at[1].toFixed(1)}px) scale(${at[2].toFixed(4)})` : ''; }; let from_ = [0, 0, 1], to = [0, 0, 1], beside = 0, high = 0;
  story.className = 'story'; story.setAttribute('aria-hidden', 'true'); for (const e of [one('.lead span'), ...way.querySelectorAll('.why')]) { const p = document.createElement('p'), parts = e.matches('.why') ? [...e.children] : [e]; p.append(...parts.flatMap((x) => [x.cloneNode(true), ' '])); story.append(p); } told.append(story); sure.hidden = false; const texts = [...story.children] as HTMLElement[];
  /** The headline has its small place in the page, as one line. This measures from where it starts, and how large it is there, as two lines. Returns by how much the text is too long for the empty chart. */
  const lay = (): number => {
    const left = px(one('.board'), 'paddingLeft'), small = px(head, 'fontSize'); high = px(head, 'lineHeight'); head.style.fontSize = 'calc(var(--h2) * var(--fit, 1))'; const large = px(head, 'fontSize'), top = Math.min(40, innerHeight * 0.045), s = large / small; head.style.fontSize = '';
    from_ = [left - lines[0]!.offsetLeft, top - lines[0]!.offsetTop, s]; beside = lines[1]!.offsetLeft - lines[0]!.offsetLeft; const foot = top + 2 * high * s; lead.style.top = `${Math.round(lead.offsetLeft > left + 40 ? Math.max(top, foot - lead.offsetHeight - large * 0.1) : foot + Math.min(26, large * 0.42))}px`; to = [story.offsetLeft - lead.offsetLeft, story.offsetTop - lead.offsetTop, px(story, 'fontSize') / px(lead, 'fontSize')];
    return Math.max(foot, lead.offsetTop + lead.offsetHeight) + 20 - stairs.offsetTop - from.offsetTop;
  };
  /** down: 0 at the top, and 1 at its place. step: 0 is the start, then come the rounds and the result. q: how far the round is. */
  const tell = (down: number, step: number, q: number): void => {
    const on = holds(), x = mix(from_[0]!, 0, down), y = mix(from_[1]!, 0, down), s = mix(from_[2]!, 1, down); move(lines[0]!, on && down < 1 ? [x, y, s] : undefined); move(lines[1]!, on && down < 1 ? [x + beside * (s * smooth(part(down, 0.3, 0.7)) - 1), y + high * s * (1 - smooth(part(down, 0.7, 1))), s] : undefined);  // the second line first goes to the side, and then up, so the two never touch
    move(lead, on && down ? [to[0]! * down, to[1]! * down, mix(1, to[2]!, down)] : undefined); lead.style.opacity = on ? String(1 - part(down, 0.4, 0.8)) : ''; rule.toggleAttribute('data-on', down > 0.45); told.toggleAttribute('data-down', down > 0.985); told.toggleAttribute('data-end', step === texts.length - 1);
    texts.forEach((e, i) => { e.toggleAttribute('data-now', i === step); if (i === step) [...e.children].forEach((s, k, l) => s.toggleAttribute('data-on', q >= [0, TESTED, OVER][k + 3 - l.length]!)); });
  };
  return { lay, tell };
}

/** `still` says that the page stands still for the whole visit. */
export function climbing(section: HTMLElement, still: boolean): void {
  const all = (q: string) => [...section.querySelectorAll<HTMLElement>(q)], [way, stairs, height, number] = ['.way', '.stairs', '.height', '.height b'].map((q) => section.querySelector<HTMLElement>(q)!) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement], items = all('.rounds > li'), labels = all('.stairs .to');
  const rounds = JSON.parse(stairs.dataset.rounds!) as Array<Array<[number, End]>>, high = Number(stairs.dataset.high), N = rounds.length, ALL = READ + GLIDE + SEEN + N * ROUND + LAST, HEAD = (READ + GLIDE + SEEN) / ALL, TAIL = LAST / ALL, span = ROUND / ALL, { lay, tell } = telling(way);
  const to = sheet('climb-print'), layer = document.createElement('canvas'), picture = document.createElement('canvas'), x = to.getContext('2d')!, line = picture.getContext('2d')!; stairs.append(to); to.hidden = false; section.dataset.live = ''; let w = 0, h = 0, at = 0;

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
    for (; win < labels.length; win++) labels[win]!.removeAttribute('data-on'); const out = smooth(part(p, 1 - TAIL, 1 - TAIL * 0.4)); if (out > 0.3) now = N + 1; items.forEach((li, i) => li.toggleAttribute('data-now', i === now));  // the last text is the result
    const q = now > 0 && now <= N ? part(p, HEAD + (now - 1) * span, HEAD + now * span) : 1; tell(smooth(part(p, READ / ALL, (READ + GLIDE) / ALL)), now === 1 && q < TESTED ? 0 : now, now === 1 && q < TESTED ? 1 : q); at = p;  // while the first copies come out, the text still says what they are
    if (out) { tip = mix(X(N), w, out); bar(X(N), tip); }
    x.clearRect(0, 0, w, h); const ink = tip ? pen() : null;  // no graphics start before there is a line
    if (ink) { ink.draw(layer, picture, { width: w, height: h, live: true, only: 2, drop: h * 0.92, rest: 0.1, reach: 0.25 + 0.75 * p, bleed: 0.6, cover: 0.4, run: p * 300, stop: 1 }); x.drawImage(layer, 0, 0);
      for (let c = 0; c < w; c += 2) { const edge = low[c]!; if (edge >= 0) x.clearRect(c, edge + (edge > h * 0.9 ? 0 : Math.max(0, tip - c) * 1.5), 2, h); } }  // a line is as long as the climb has left it behind, and none hang from the ground
    x.drawImage(picture, 0, 0); for (const f of later) f(); number.textContent = `${Math.round(v).toLocaleString('en-US')}x`; height.toggleAttribute('data-on', v >= 1.5);  // "1x faster" says nothing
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
  const again = hold(way, (p, enter) => { if (w) paint(p, enter); }, { still, pace: 2.4, own: 15, need: lay, stops: () => (at <= READ / ALL ? [] : [(READ + GLIDE + SEEN / 2) / ALL, ...rounds.map((_, i) => HEAD + (i + 1) * span), 1 - TAIL * 0.4]) });  // nobody loses the first text while reading it
  new ResizeObserver(() => { const s = cells(to, stairs.clientWidth, stairs.clientHeight); w = s.width; h = s.height; for (const c of [to, picture]) { c.width = w; c.height = h; } again(); }).observe(stairs); void document.fonts.ready.then(again);
}
