/** The page around the machine: it takes the computer apart as you scroll, and lets you use it, break it and put it back. */
import { attachInput, createScreen, launch, mac, missingFeatures, type Sandbox } from '../web/src/browser.ts';
import { chase, glow, hold as holding, stay as staying } from './brand/scene.js';
import { climbing } from './climb.ts';
import { type Dots, dots, type Face } from './dots.ts';
import { hanging, inked, melting } from './drips.ts';
import { copied, hide, part, type Place, type Prints, prints, say, type Seat, shown, smooth } from './print.ts';
import { racing } from './race.ts';
import { compose, SIZE } from './scene.ts';
import { adding, dripping, pouring, trying, weighing } from './scenes.ts';
import { sessions } from './sessions.ts';
declare const SCALE: number;  // milliseconds across the bars, set by the build
declare global { interface Window { scuba?: Sandbox } }
const $ = <T extends Element = HTMLElement>(q: string) => document.querySelector<T>(q)!, $$ = <T extends Element = HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];
const root = document.documentElement; root.classList.add('js'); root.dataset.main = '';
if (!root.classList.contains('still')) { addEventListener('beforeprint', () => { root.classList.add('still'); $('#chart').classList.remove('wait'); }); addEventListener('afterprint', () => root.classList.remove('still')); }  // on paper nothing holds, and each scene stands there at its end
const still = root.classList.contains('still'), phone = matchMedia('(max-width: 760px), (max-aspect-ratio: 1/1)'), touch = matchMedia('(pointer: coarse)');
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v)), win = (p: number, a: number, b: number) => clamp((p - a) / (b - a)), sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const across = (t: number) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2), mix = (a: number, b: number, t: number) => a + (b - a) * t, count = (n: number) => Math.round(n).toLocaleString('en-US'), short = (ms: number) => (ms < 10 ? ms.toFixed(1) : count(ms));
const watch = (el: Element, f: (on: boolean) => void, o: IntersectionObserverInit = {}) => new IntersectionObserver((l) => f(l.at(-1)!.isIntersecting), o).observe(el);

// ---- the machine
const machine = $('#machine'), live = $('#live'), use = $<HTMLButtonElement>('#use'), done = $<HTMLButtonElement>('#done'), hold = $<HTMLButtonElement>('#hold'), stage = $('#top'), scene = $('#scene'), whole = $('#whole-text');
let vm: Sandbox | undefined, starting: Promise<Sandbox> | undefined, entering: Promise<void> | undefined, detach: (() => void) | undefined, playing: Promise<void> | undefined, canvas: HTMLCanvasElement | undefined;
let jobs = 0, mine = false, gone = false, onStage = true;  // work of the page in the machine; the visitor has used it; its system is deleted
const status = (t: string, on = false) => { live.textContent = t; live.toggleAttribute('data-on', on); };
/** The words beside the closed computer, at the end of the stage. */
const beside = (text: string, title = 'The comp<span class="sc-open">u</span>ter is back together') => { $('#whole').innerHTML = title; whole.textContent = text; };
/** A button that is off keeps the keyboard focus, so nobody loses their place. */
const off = (b: HTMLElement, v: boolean) => { if (v) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled'); }, isOff = (b: HTMLElement) => b.hasAttribute('aria-disabled');
/** Gives the keyboard focus to the start button, or to the machine when the button cannot be seen. */
const seat = () => (use.hidden || getComputedStyle(use).visibility === 'hidden' ? machine : use).focus({ preventScroll: true }); machine.tabIndex = -1;
/** The machine starts when all its files are here and the page has nothing else to do. */
const idle = () => new Promise<void>((r) => { if ('requestIdleCallback' in window) requestIdleCallback(() => r(), { timeout: 900 }); else setTimeout(r, 60); });
/** One machine at a time. After a failure or a stop, the next call starts a new one. */
function start(): Promise<Sandbox> {
  return starting ??= (async () => {
    const lacks = missingFeatures(); if (lacks.length) { status('This browser cannot run it here'); throw new Error(`This browser lacks ${lacks.join(', ')}.`); }
    status('Loading Linux'); beside(`It is starting. Then ${touch.matches ? 'it is yours' : 'click it and type'}.`); $('#yours').hidden = false; const c = canvas = document.createElement('canvas'); c.setAttribute('aria-label', `The screen of the computer. ${mac ? 'Control Option Q' : 'Control Alt Q'} leaves it.`); c.setAttribute('role', 'application'); machine.append(c); const screen = createScreen(c), drop = () => {
      if (!tries) $('#yours').hidden = true;
      leave(); machine.removeAttribute('data-live'); runs(false); screen.close(); c.remove(); vm = undefined; starting = undefined;
      gone = false; saved = ''; heading(); melt.clear(); use.hidden = false; off(back, true); off(wreck, false);
      resetCheckpoint(); result.textContent = 'The guest stopped. Start again with a new guest.';
      beside(`${touch.matches ? 'Tap' : 'Click'} it to start it again.`);
    };
    try {
      const m = await launch({ mode: 'desktop', ...SIZE, onCreate: (v) => screen.attach(v), onLoaded: () => { status('Starting Linux'); return idle(); } }), ms = m.boot_.bootMs, slow = ms > 2 * SCALE; status('Opening its programs'); yours(ms);
      m.on((e) => { if (e.type === 'exit' && e.reason !== 'killed') { drop(); m.kill(); status('The computer stopped. Use it to start a new one.'); } });
      await compose(m).catch(() => { }); if (!c.isConnected) throw new Error('It stopped.');
      status(slow ? 'Running' : `Started in ${count(ms)} ms`, true); live.append(Object.assign(document.createElement('span'), { textContent: slow ? ' in this tab' : ', in this tab' })); machine.setAttribute('data-live', ''); runs(true); vm = window.scuba = m;  // the header, the picture and the text change in one moment
      beside(`It ran the whole time, even in pieces.${touch.matches ? '' : ' Click its screen and type something.'}`, 'The comp<span class="sc-open">u</span>ter is <span class="sc-open">s</span>till running'); place(); void again(); void play(); return m;
    } catch (e) { drop(); status('The computer did not start. Try again.'); throw e; }
  })();
}
/** Types like a person, once through, until somebody else needs the computer. */
const free = () => !!vm && !jobs && !mine && !detach && onStage && !document.hidden && !still;
const LINES = ['sh hello.sh', 'cat shop.txt', 'free -m | head -2', 'clear', 'uname -srm', 'awk -f total.awk shop.txt', 'ls']; let next = 0;
const rest = async (ms: number) => { for (const end = performance.now() + ms; performance.now() < end && free();) await sleep(40); };
function play(): Promise<void> {
  return playing ??= (async () => {
    await rest(1200); hold.hidden = !free();
    while (free() && next < LINES.length) { const l = LINES[next]!, m = vm!; for (const c of l) { if (!free()) { await m.key('ctrl+u'); return; } await m.type(c); await rest(70 + Math.random() * 60); } await rest(160); if (!free()) { await m.key('ctrl+u'); return; } await m.type('\n'); next++; await rest(l === 'clear' ? 300 : 2200); }
  })().catch(() => { }).finally(() => { playing = undefined; if (document.activeElement === hold) seat(); hold.hidden = true; });
}
hold.onclick = () => { mine = true; seat(); };
/** The visitor gets the keyboard only if they are still at the machine when it is ready. */
function enter(): Promise<void> {
  return entering ??= (async () => {
    if (detach) return; off(use, true); use.textContent = vm ? 'One moment' : 'Starting';
    try {
      const m = await start(); if (touch.matches) { const had = document.activeElement === use; use.hidden = true; if (had) seat(); return; } if (jobs) return; mine = true; await playing; place(true);
      const f = document.activeElement; if (jobs || m !== vm || !onStage || open_ > 0.05 || !machine.closest('#slot-top') || (f && f !== document.body && f !== use && f !== machine)) return;
      detach = attachInput(canvas!, () => vm, { onPaste: (t) => void m.paste(t).catch(() => { }), onCopy: () => void m.getClipboard().then((t) => navigator.clipboard.writeText(t)).catch(() => { }), onRelease: leave });
      canvas!.tabIndex = 0; canvas!.focus({ preventScroll: true }); machine.setAttribute('data-using', ''); done.hidden = false; $('#keys').textContent = mac ? 'Ctrl+Option+Q' : 'Ctrl+Alt+Q'; wake();
    } catch (e) { status((e as Error).message.includes('lacks') ? (e as Error).message : 'The computer did not start. Try again.'); } finally { off(use, false); use.textContent = touch.matches ? 'Start the computer' : 'Use the computer'; }
  })().finally(() => { entering = undefined; });
}
function leave(): void { if (!detach) return; const had = document.activeElement === canvas; detach(); detach = undefined; canvas!.blur(); canvas!.removeAttribute('tabindex'); machine.removeAttribute('data-using'); done.hidden = true; if (had) seat(); wake(); }
use.onclick = () => void enter(); done.onclick = leave;
machine.addEventListener('click', () => { if (!detach && machine.closest('#slot-top') && open_ < 0.05) void enter(); });
if (touch.matches) use.textContent = 'Start the computer';
// The first screen paints first. Then a computer with room for it gets the machine without a click.
const saves = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
if (!touch.matches && !saves) addEventListener('load', () => setTimeout(() => void start().catch(() => { }), 250));
else { status('Ready to start'); beside(`${touch.matches ? 'Tap' : 'Click'} it to start.`); }

// ---- the stage
const pin = $('.stage .pin'), rig = $('#rig'), intro = $('#intro'), title = $('#intro h1'), side = $('#intro .side'), ORDER = ['screen', 'linux', 'processor', 'memory', 'disk'], plates = ORDER.map((n) => $(`.plate[data-part=${n}]`)), corners = plates.map((p) => p.querySelector('.corner')!), texts = $$('#parts li');
const NS = 'http://www.w3.org/2000/svg', leads = ORDER.map((n) => { const g = document.createElementNS(NS, 'g'), li = $(`#parts [data-part=${n}]`); g.innerHTML = '<line/><circle r="4"/><text></text><text class="n"></text>'; g.querySelectorAll('text')[0]!.textContent = li.querySelector('h2')!.textContent!.replace('The ', '').replace(/^./, (c) => c.toUpperCase()); g.querySelectorAll('text')[1]!.textContent = li.querySelector('.fact')!.textContent; $('#leads').append(g); return g; });
// Dotted lines from plate to plate, at the three corners that can be seen, show that the parts belong together.
const ties = document.createElementNS(NS, 'path'), posts = plates.map((p) => ['a', 'b', 'c'].map((n) => p.appendChild(Object.assign(document.createElement('b'), { className: `post ${n}` })))); $('#leads').prepend(ties);
let open_ = 0, at = 0, aim = 0, away = true, flat = 0, px = 0, py = 0, tx = 0, ty = 0, out = still ? 1 : 0, frame = 0, last = 0, seen = true, wet = false, spare = 1e9;
/** Without a graphics processor the crew would stop the page for two seconds, so it stays a still print there. */
const slow = () => { const g = document.createElement('canvas').getContext('webgl2'); if (!g) return true; let name = String(g.getParameter(g.RENDERER)); if (/^WebKit/.test(name)) { const e = g.getExtension('WEBGL_debug_renderer_info'); if (e) name = String(g.getParameter(e.UNMASKED_RENDERER_WEBGL)); } return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name); };
/** The lines, the prints and the crew each need WebGL, and to make that takes time. So the first screen comes first, and they are made after it, or when somebody gets to them sooner. */
const hang = hanging(scene), press = () => (print === undefined ? (print = prints(rig, plates, () => vm, () => wake()) ?? null) : print), crew = () => { if (!stands && !slow()) void import('./brand/crew.js'); stands = true; }; let stands = false, print: Prints | null | undefined = still ? null : undefined;  // undefined: not made yet
/** The screen of the computer is a print while it does not run: at the top of the page, turned like the computer, and flat in the section where it gets broken. The entrance of the page does not wait for the prints. */
const less = matchMedia('(prefers-reduced-motion: reduce)'), calm = () => still || less.matches, broken = $('#slot-undo'), runs = (v: boolean) => { upper?.turn(v); lower?.turn(v); if (v) stage.setAttribute('data-ready', ''); }; let upper: Dots | undefined, lower: Dots | undefined, laying = 0;
function lay(): void { laying = 0; if (!lower) return; const w = broken.clientWidth, h = broken.clientHeight, more = lower.draw([[0, 0, 1], [w, 0, 1], [0, h, 1]], performance.now()); broken.toggleAttribute('data-off', lower.whole()); if (more) laying ||= requestAnimationFrame(lay); }
function shade(): void {
  upper = dots(scene, (c) => rig.after(c), $('#machine img'), () => calm() || !seen, wake); lower = dots(broken, (c) => broken.append(c), $('#slot-undo > img'), () => { const b = broken.getBoundingClientRect(); return calm() || b.bottom < 0 || b.top > innerHeight; }, lay);
  stage.toggleAttribute('data-dots', !!upper); stage.toggleAttribute('data-ready', !upper); if (vm) runs(true); new ResizeObserver(lay).observe(broken); wake();
}
const unit = () => (phone.matches ? innerWidth / 390 : Math.min(innerWidth / 1440, innerHeight / 900, 1.333));
/** The way through the stage, in windows: where the first part begins, how long each part stands, where the computer closes again, and the end. The change from one part to the next is short. FLING: so many windows a second at most, so nobody goes past a part without seeing it. */
const FIRST = 0.8, LONG = 1.35, LAST = FIRST + 5 * LONG, END = LAST + 1.1, FLING = 2.8, CHANGES = [[0.12, FIRST + 0.05], ...[1, 2, 3, 4].map((k) => [FIRST + k * LONG - 0.1, FIRST + k * LONG + 0.05]), [LAST - 0.1, LAST + 0.2]] as Array<[number, number]>;
/** The next part comes up over the end of the stage, and that is no way of its own. */
const progress = () => END * clamp(-stage.getBoundingClientRect().top / Math.max(1, stage.offsetHeight - innerHeight + Math.min(0, Number.parseFloat(getComputedStyle(stage).marginBottom) || 0)));
let rested = false, pause: ReturnType<typeof setTimeout> | undefined;
/** A change that has begun still ends when the scroll rests in the middle of it. */
const settled = (p: number): number => { const c = rested ? CHANGES.find(([a, b]) => p > a && p < b) : undefined; return c ? (p < mix(c[0], c[1], 0.3) ? c[0] : c[1]) : p; };
function pose(now: number): void {
  frame = 0; const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now;
  const p = still ? 0 : settled(progress()), ease = (x: number, to: number, tau: number) => { const v = x + (to - x) * (1 - Math.exp(-dt / tau)); return Math.abs(to - v) < 0.0004 ? to : v; };
  at = away || Math.abs(p - aim) > 1.2 ? p : chase(at, p, dt, 1 / FLING); aim = p; away = !seen;  // a jump to another place is no fling, and shows its place at once
  flat = ease(flat, detach ? 1 : 0, 0.07); px = ease(px, tx, 0.18); py = ease(py, ty, 0.18);
  if (detach && !still && p > 0.17 && p < LAST + 0.13) leave();
  const base: Seat = { W: plates[0]!.offsetWidth / 2, H: plates[0]!.offsetHeight / 2, x: rig.offsetLeft, y: rig.offsetTop, wide: scene.clientWidth, high: scene.clientHeight }, below = title.offsetTop + title.offsetHeight, sideAt = side.offsetTop, lastAt = texts[5]!.offsetTop;  // all that this needs to know about the layout, before it writes anything
  const u = unit(), small = phone.matches, o = still ? 0 : across(win(at, 0.17, 0.75)) * (1 - across(win(at, LAST - 0.07, LAST + 0.2))), ending = win(at, LAST, LAST + 0.17); open_ = o; stage.toggleAttribute('data-open', o > 0.3); stage.toggleAttribute('data-shut', !o);
  const w = ORDER.map((_, k) => { const a = FIRST + k * LONG; return still ? 0 : across(win(at, a - 0.1, a + 0.05)) * (1 - across(win(at, a + LONG - 0.1, a + LONG + 0.05))); });
  const gap = mix(small ? 7 : 12, small ? 92 : 172, o), lift = small ? 62 : 120, h = 2 * base.H, aside = small ? 5 * u * w.reduce((a, v, i) => a + v * (4 - i), 0) : 0;  // on a phone, the higher the lit part, the more it comes to the right: the stack makes room for it
  const cx = mix(base.x, small ? innerWidth / 2 - aside : Math.min(innerWidth * 0.565, innerWidth - 190 - 434 * u), o), cy = mix(base.y, small ? innerHeight * 0.37 : innerHeight * 0.52, o);
  const under = below - 14 * u, used = Math.min(960 / (2 * base.W), small ? 1 : Math.min(1.07, (innerHeight - under - 8) / (h + 8))), down = small ? 0 : flat * Math.max(0, under + used * (h / 2 + 4) - base.y);  // in use, the screen stays between the headline and the end of the window
  const up = ending * (!small ? 46 * u : innerWidth > innerHeight ? base.y - h / 2 - 84 : 0);  // at the end, the computer comes up beside its text, and in a low window to the header
  const k = (1 - o) * (1 - flat), scale = mix(mix(small ? 0.9 : 0.88, used, flat), small ? 0.68 * Math.min(1, (innerHeight * 0.64 - 60) / (innerWidth * 1.12)) : 0.6, o);  // on a phone, the parts stay above their text
  const turned = `perspective(${(small ? 1100 : 2600) * u}px) translate3d(${cx - base.x}px, ${cy - base.y + down - up}px, 0) scale(${scale}) rotateX(${mix((small ? 9 : 11) * k - py * 3 * k, 56, o)}deg) rotateY(${((small ? -15 : -19) + px * 5) * k}deg) rotateZ(${mix(0, -41 + 6 * win(at, FIRST, LAST), o)}deg)`; rig.style.transform = turned;
  const thick = mix(small ? 320 : 420, small ? 5 : 12, win(o, 0, 0.3)); plates[0]!.style.setProperty('--thick', String(thick));  // the case of the closed computer draws back first, and then its parts come out behind it
  const places: Place[] = []; plates.forEach((el, i) => { let z = (2 - i) * gap; if (o < 1) z = mix(-i * gap, z, o); let y = 0; w.forEach((v, f) => { z += v * (i < f ? lift : i > f ? -lift * 0.7 : 0) - v * (2 - f) * gap * 0.08; if (i === f) y = v * h * 0.34; }); el.style.transform = `translate3d(0, ${y}px, ${z * u}px)`; el.toggleAttribute('data-now', w[i]! > 0.5); const over = Math.max(0, ...w.map((v, f) => (i < f ? v : 0))); el.style.setProperty('--seen', String(1 - over * 0.72)); places.push({ y, z: z * u, bright: 1 - over * 0.72 }); });
  const lit = o > 0.15 && 2 * base.W * scale > 150 ? Math.max(0, w.findIndex((v) => v > 0.5)) : -1, ink = lit < 0 ? print : press(), slips = lit >= 0 && ink?.draw(new DOMMatrix(turned), places, lit, (small ? 5 : 12) * u, u, win(o, 0.5, 0.9), now, base); if (ink) { if (lit < 0) ink.hide(); stage.toggleAttribute('data-print', lit >= 0 && slips !== undefined); }
  const gone = still ? 0 : win(at, 0.12, 0.34); intro.style.opacity = String(1 - gone); intro.style.transform = gone ? `translateY(${-gone * 60 * u}px)` : ''; intro.style.visibility = gone >= 1 ? 'hidden' : '';
  if (!still) texts.forEach((el, i) => { const v = i < 5 ? w[i]! : ending; el.style.opacity = String(win(v, 0.5, 1)); el.style.transform = `translateY(${(1 - v) * 26}px)`; });
  // The lower edge of the case runs: short lines on the closed computer, and they go in while it opens.
  const hung = wet ? k * (1 - win(o, 0, 0.06)) : 0; out = hung < out ? hung : ease(out, hung, 0.24);
  let turning = false; {
    const m = new DOMMatrix(turned), W = 2 * base.W, lip = 3 * u + 1, at3 = (x: number, y: number, z = 0) => { const q = m.transformPoint({ x, y, z }); return [q.x + base.x * q.w, q.y + base.y * q.w, q.w]; }, corner = (x: number, z = 0) => { const [a, b, w] = at3(x * (W / 2 + lip), h / 2 + lip, z) as [number, number, number]; return { x: a / w, y: b / w }; };
    const edge = [corner(-1), corner(1), corner(1, -thick * u)], low = Math.max(...edge.map((e) => e.y)), room = small ? (ending ? lastAt : sideAt) - low - 12 : still ? innerHeight - low - 14 : (innerHeight - low) * 1.8;
    if (upper) { const X = W / 2 + lip, Y = h / 2 + lip, under: Face = [at3(-X, Y), at3(X + 4, Y), at3(-X, Y, -thick * u)]; turning = upper.draw([at3(-W / 2, -h / 2), at3(W / 2, -h / 2), at3(-W / 2, h / 2)], now, o < 0.3 && k > 0.02 ? under : undefined, 1 - win(o, 0.02, 0.14), room, base.wide, base.high); const whole = upper.whole(); stage.toggleAttribute('data-off', whole); if (whole) stage.setAttribute('data-ready', ''); }
    if (!o && !ending) spare = room; hang(edge, Math.min(room, ending ? room : spare) > 24 ? out : 0, room, base.x + W * 0.503, Math.floor(base.y), base.wide, base.high);
  }  // where the closed computer has no room for lines, none come while it opens
  const line = small ? 0 : win(o, 0.75, 1); ties.style.opacity = String(line); if (line) { const c = corners.map((x) => x.getBoundingClientRect()), b = pin.getBoundingClientRect(), ends = posts.map((l) => l.map((x) => x.getBoundingClientRect())); ties.setAttribute('d', [0, 1, 2].map((k) => `M${ends.map((l) => `${l[k]!.left} ${l[k]!.top - b.top}`).join('L')}`).join('')); const x2 = Math.min(Math.max(...c.map((r) => r.left)) + 34 * u, innerWidth - 190); let floor = -99; c.map((r, i) => [r.top - b.top, i] as const).sort((a, z) => a[0] - z[0]).forEach(([y, i]) => { const g = leads[i]!, yy = Math.max(y, floor + 40); floor = yy; const l = g.firstElementChild!; for (const [n, v] of [['x1', c[i]!.left], ['y1', y], ['x2', x2], ['y2', yy]] as const) l.setAttribute(n, String(v)); g.children[1]!.setAttribute('cx', String(c[i]!.left)); g.children[1]!.setAttribute('cy', String(y)); for (const [t, d] of [[2, -2], [3, 15]] as const) { g.children[t]!.setAttribute('x', String(x2 + 10)); g.children[t]!.setAttribute('y', String(yy + d)); } g.style.opacity = String(line); g.toggleAttribute('data-now', w[i]! > 0.5); }); } else for (const g of leads) g.style.opacity = '0';
  machine.classList.toggle('slot-ready', o < 0.05 && !detach);
  if (seen && (at !== p || flat !== (detach ? 1 : 0) || px !== tx || py !== ty || out !== hung || slips || turning)) wake();
}
function wake(): void { if (!frame) { frame = requestAnimationFrame(pose); } }
watch(stage.appendChild(Object.assign(document.createElement('i'), { className: 'open' })), (on) => { seen = onStage = on; place(); if (on) { wake(); if (free()) void play(); } else leave(); });  // the part of the stage that nothing covers
/** On a phone, the text under the computer goes down a little when the first screen has room for it, so that the lines can hang. */
function air(): void { side.style.setProperty('--hang', '0px'); if (phone.matches) side.style.setProperty('--hang', `${clamp(pin.clientHeight - side.offsetTop - side.offsetHeight - 20, 0, 64)}px`); }
inked(wake); addEventListener('resize', () => { $('.sc-crew').style.removeProperty('--n'); air(); wake(); });  // brand/crew.js counts the columns of the crew after the layout, and the styles know them before it
if (!still && matchMedia('(hover: hover)').matches) stage.addEventListener('pointermove', (e) => { tx = (e.clientX / innerWidth) * 2 - 1; ty = (e.clientY / innerHeight) * 2 - 1; if (open_ < 1) wake(); }, { passive: true });
/** The one screen of the one machine moves to the section that needs it, but not while both sections can be seen. */
function slot(q: string): void { const s = $(q); if (machine.parentElement !== s) { leave(); s.append(machine); } }
let undoNear = false;
/** While both can be seen, the other one shows a copy of the screen, so it is one computer that goes from one to the other. */
const twin = Object.assign(document.createElement('canvas'), { className: 'twin', hidden: true }); twin.setAttribute('aria-hidden', 'true'); let copying = 0, then = 0;
function mirror(now = 0): void {
  copying = 0; const d = vm?.display; hide(twin, !d || !seen || !undoNear); if (twin.hidden || !d) return; copying = requestAnimationFrame(mirror); if (now && now - then < 80) return; then = now;
  const s = $(machine.closest('#slot-top') ? '#slot-undo' : '#slot-top'), { width: w, height: h } = d; if (twin.parentElement !== s) s.append(twin); if (twin.width !== w || twin.height !== h) { twin.width = w; twin.height = h; }
  const x = twin.getContext('2d')!, to = x.createImageData(w, h), px = new Uint32Array(to.data.buffer), from = new Uint32Array(d.memory.buffer, d.offset, w * h); for (let i = 0; i < px.length; i++) { const v = from[i]!; px[i] = 0xff000000 | ((v & 255) << 16) | (v & 0xff00) | ((v >> 16) & 255); } x.putImageData(to, 0, 0);
}
function place(top = false): void { if (!copying) mirror(); if (jobs) return; const here = !!machine.closest('#slot-top'); if (here && !top) { if (undoNear && !seen) slot('#slot-undo'); } else if (top || !undoNear) slot('#slot-top'); }
watch($('#undo'), (on) => { undoNear = on; place(); }, { rootMargin: '40% 0px' });
void Promise.race([document.fonts.ready, sleep(1200)]).then(() => { air(); pose(performance.now()); root.classList.add('go'); shade(); setTimeout(() => { wet = true; wake(); }, still ? 0 : 1500); setTimeout(() => press()?.ready(), 2200); setTimeout(crew, 3000); });  // one after the other, and none of them while the first screen still moves
watch($('#floor'), (on) => { if (on) crew(); }, { rootMargin: '150% 0px' });

// ---- speed
const chart = $('#chart'); let k = 1;
function run(): void { chart.classList.remove('run'); chart.classList.add('wait'); void chart.offsetWidth; chart.classList.add('run'); chart.classList.remove('wait'); }
if (!still) { chart.classList.add('wait'); watch(chart, (on) => { if (on && chart.classList.contains('wait')) setTimeout(run, 350); }, { threshold: 0.75 }); }
$('#again').onclick = run;
/** The four figures come up to the chart that stands there. Where both fit into the window, they stand together for a while. */
const stay = $('.stay'), figures = $('.figures'), fits = () => requestAnimationFrame(() => { const a = chart.offsetHeight, b = figures.offsetHeight; stay.style.setProperty('--chart', `${a}px`); stay.style.setProperty('--figures', `${b}px`); stay.toggleAttribute('data-both', $('.bar').offsetHeight + a + b + 54 <= innerHeight); }); for (const e of [chart, figures]) new ResizeObserver(fits).observe(e); addEventListener('resize', fits);
/** The chart with its headline holds longer than all other scenes. The scroll goes through the rows with the marker, and it ends at the row of the visitor, or at the fastest one when the computer does not run here. */
const show = $('.show'), desk = $('.desk'), bar = $('.bar');
holding(show, (p) => { const rows = $$('.lane:not([hidden])'), end = $('#yours').hidden ? rows[0] : rows.at(-1), now = still || p >= 0.66 ? end : rows[Math.floor(win(p, 0.12, 0.66) * rows.length - (p < 0.12 ? 1 : 0))]; for (const e of $$('.lane')) e.toggleAttribute('data-on', e === now); }, { still, pace: 1.2, need: () => stay.getBoundingClientRect().top - desk.getBoundingClientRect().top + chart.offsetHeight + bar.offsetHeight + 40 - innerHeight });
/** A start in a busy moment says little about a browser. So long before the chart is in the window, a slow one is repeated, twice at most, with a new machine that goes away at once. The bar shows the best of them, and says so. */
let best = Infinity, tries = 0, close = false, timing = false;
async function again(): Promise<void> { if (timing) return; timing = true; while (close && vm && !detach && !jobs && !document.hidden && best > SCALE && tries < 3) { await sleep(300); const m = await launch({ mode: 'desktop', ...SIZE, onLoaded: idle }).catch(() => undefined); if (!m) break; m.kill(); yours(m.boot_.bootMs); } timing = false; }
watch(chart, (on) => { close = on; if (on) void again(); }, { rootMargin: '900% 0px' });
/** The visitor's own start gets a bar on the same ruler. A slow start makes the ruler longer. */
function yours(now: number): void { tries++; best = Math.min(best, now); const ms = best, li = $('#yours'); if (ms > SCALE && tries < 3) return; if (tries > 1) li.querySelector('.who')!.textContent = `In your browser, best of ${tries} starts`; const top = Math.max(SCALE, Math.ceil(ms / 100) * 100); k = SCALE / top; chart.style.setProperty('--k', String(k)); li.style.setProperty('--desktop', String(ms / SCALE)); li.style.setProperty('--desktop-ms', `${ms}ms`); li.querySelector('b mark')!.textContent = `${count(ms)} ms`; li.hidden = false; $$('.ruler span').forEach((s, i, l) => { s.textContent = `${(top / 5) * i}${i === l.length - 1 ? ' ms' : ''}`; }); }

// ---- undo
const wreck = $<HTMLButtonElement>('#wreck'), back = $<HTMLButtonElement>('#back'), result = $('#result'); let saved = ''; off(back, true); back.disabled = false;
const melt = melting($('#slot-undo'), $('#uses h2'), calm);
const steps = $$('.checkpoint span'), [snapshotStep, deleteStep, restoreStep] = steps;
function resetCheckpoint() {
  for (const label of steps) { label.removeAttribute('data-current'); label.removeAttribute('data-complete'); }
}
function checkpoint(step: HTMLElement, message: string) {
  for (const label of steps) label.toggleAttribute('data-current', label === step);
  result.textContent = message;
}
const heading = () => $('#now').toggleAttribute('data-gone', gone);  // the headline marks the half that can be done now
const word = $('#slot-undo .word'); let intact: number | boolean = false;  // true, or a place of the scroll: the visitor has just put the system back, and it stays whole until the scroll goes on
/** While the scene holds, the scroll shows both halves on a print of the screen: it runs down, and it comes back. The computer is back before the hold ends, so a fast scroll sees it too. As soon as the visitor does it, the scene is theirs. */
const replay = holding($('#undo .hold'), (q) => { if (intact === true) intact = q; else if (intact !== false && Math.abs(q - intact) > 0.02) intact = false; const p = intact === false ? part(q, 0, 0.84) : 1, mine = jobs || gone || saved, back = p > 0.5; melt.play(mine ? 0 : back ? 1 - smooth(part(p, 0.6, 0.84)) : smooth(part(p, 0.1, 0.36)), (w, h) => shown(vm, w, h) ?? copied($<HTMLImageElement>('#slot-undo > img'), w, h)); $('#now').toggleAttribute('data-back', !mine && back && p < 0.93); word.dataset.says = mine || p < 0.24 || p > 0.78 ? '' : back ? 'back' : 'gone'; }, { still, pace: 1, own: 5, stops: [0.385, 0.8] }); inked(replay);
if (!still) { for (const q of ['#undo', '#agents', '#copies', '#climb', '#climb > .hold', '#score', '#tools', '#speed', '#size', '#start', '#floor-edge']) glow($(q)); dripping($('#undo'), '#FF7839', $('#uses .wrap')); }
/** Opens a terminal of its own: the one on the desktop can be busy with something of the visitor. It covers that one. */
async function terminal(m: Sandbox): Promise<void> {
  const old = await m.windows(), under = old.find((w) => w.title === 'st'), known = new Set(old.map((w) => w.id)); let w: (typeof old)[number] | undefined;
  await m.exec(`DISPLAY=:0 setsid st -g 58x12+${under?.x ?? 80}+${under?.y ?? 320} > /dev/null 2>&1 &`); for (let i = 0; i < 60 && !w; i++) { await sleep(50); w = (await m.windows()).find((x) => !known.has(x.id)); }
  if (!w) throw new Error('No terminal opened. Close a window in the computer and try again.'); await m.click(Math.max(20, w.x + 60), Math.max(4, w.y - 12)); await m.waitForIdle({ quietMs: 120, timeoutMs: 3000 }).catch(() => { });
}
wreck.onclick = async () => {
  if (isOff(wreck)) return; off(wreck, true); mine = true; leave(); let m: Sandbox | undefined;
  try {
    resetCheckpoint();
    checkpoint(snapshotStep!, vm ? 'Preparing the guest.' : 'Starting Linux.');
    m = await start(); await playing; slot('#slot-undo'); jobs++; replay();
    try {
      result.textContent = 'Saving guest memory and disk.';
      saved = (await m.snapshot('Before the crash')).id;
      snapshotStep!.setAttribute('data-complete', '');
      checkpoint(deleteStep!, 'Snapshot saved. Opening the guest terminal.');
      await terminal(m);
      for (const c of 'rm -rf /*') { await m.type(c); await sleep(still ? 0 : 60); } melt.hold(m); result.textContent = 'Deleting every file.'; await m.type('\n'); await m.waitForIdle({ quietMs: 700, timeoutMs: 30_000 }).catch(() => { }); await m.type('ls\n'); await m.waitForIdle({ quietMs: 200, timeoutMs: 3000 }).catch(() => { });
      gone = !(await m.list('/')).some((entry) => entry.name === 'etc');
      heading(); if (!gone) throw new Error('The files are still there. Restore the snapshot and try again.');
      deleteStep!.setAttribute('data-complete', '');
      checkpoint(restoreStep!, 'The guest’s /etc directory is gone. Restore the saved snapshot.');
      melt.run();
    } finally { jobs--; }
  } catch (e) {
    const message = m ? (e as Error).message : 'The computer did not start. Try again.';
    if (saved) checkpoint(restoreStep!, message);
    else { resetCheckpoint(); result.textContent = message; }
  }
  if (vm && vm === m && saved) off(back, false); else off(wreck, false); place();
};
back.onclick = async () => {
  if (isOff(back)) return; off(back, true); jobs++;
  checkpoint(restoreStep!, 'Restoring guest memory and disk.');
  try {
    await melt.cover(); const r = await vm!.restore(saved); melt.gather(vm!); gone = false; heading();
    restoreStep!.setAttribute('data-complete', '');
    result.innerHTML = `<b>Back in ${short(r.restoreMs)} ms.</b>Restored ${count(r.pages)} memory pages and the guest disk.`;
    void vm!.deleteSnapshot(saved).catch(() => { }); saved = ''; intact = true; word.lastElementChild!.textContent = `Back in ${short(r.restoreMs)}\u00a0ms.`;
  } catch (e) { melt.clear(); result.textContent = (e as Error).message; }
  jobs--; if (saved && vm) off(back, false); else off(wreck, false); place(); setTimeout(replay, 900);
};

// ---- size
const size = $('#size'), sheet = $<HTMLCanvasElement>('#squares'), groups = sheet.dataset.squares!.split(' ').map(Number), total = groups.reduce((a, b) => a + b), INK = $$('#bill div').map((d) => getComputedStyle(d).getPropertyValue('--c')), EMPTY = getComputedStyle(size).getPropertyValue('--empty'), WHEN = [[0, 0.05], [0.05, 0.1], [0.1, 0.15], [0.16, 0.3], [0.31, 0.56]], pour = pouring($('.size .pin'), $('.total'), { bleed: 0.62, cover: 0.5 }), bill = $$('#bill div'), number = $('#total'); let laid: number[] = [];  // how many squares of each group are there
/** p: how far the scene is. The squares come group by group, and the number counts them. Only the squares that come or go are painted, because there are ten thousand of them. Then the headline makes room for two words, and the number runs down over the squares. */
function fill(p: number): void {
  const n = groups.map((g, i) => Math.round(g * win(p, WHEN[i]![0]!, WHEN[i]![1]!))), sum = n.reduce((a, b) => a + b); bill.forEach((d, i) => d.toggleAttribute('data-in-now', p > WHEN[i]![0]!)); if (!still) { size.toggleAttribute('data-done', p > 0.57); pour(sum === total ? win(p, 0.58, 0.86) : 0, p * 1100); } if (laid.length && n.every((v, i) => v === laid[i])) return; say(number, (sum / 1000).toFixed(1));
  const b = sheet.getBoundingClientRect(), d = Math.min(3, devicePixelRatio), W = Math.round(b.width * d), H = Math.round(b.height * d); if (W < 9 || H < 9) return; if (sheet.width !== W || sheet.height !== H) { sheet.width = W; sheet.height = H; laid = []; }
  let c = Math.floor(Math.sqrt((W * H) / total)); while (Math.floor(W / c) * Math.floor(H / c) < total) c--; const cols = Math.floor(W / c), g = c > 1 ? Math.max(1, Math.round(c * 0.16)) : 0, x = sheet.getContext('2d')!, whole = !laid.length; if (whole) x.clearRect(0, 0, W, H);
  const lay = (i: number, upto: number, ink: string) => { x.fillStyle = ink; for (; i < upto; i++) x.fillRect((i % cols) * c, Math.floor(i / cols) * c, c - g, c - g); }; let from = 0; groups.forEach((all, j) => { const now = n[j]!, was = whole ? 0 : laid[j]!; lay(from + was, from + now, INK[j]!); lay(from + now, from + (whole ? all : was), EMPTY); from += all; }); laid = n;
}
const refill = holding(size, fill, { still, pace: 1.8, own: 5, stops: [0.86] }); new ResizeObserver(() => { laid = []; refill(); }).observe(sheet);

// ---- agents at work. The address of the page names the session that the visitor picked, so a link can share it.
const shows = sessions($('#agents'), still), linked = () => { const id = /^#demo-(\w+)$/.exec(location.hash)?.[1]; if (id && shows.has(id) && !history.state?.here) requestAnimationFrame(() => shows.visit(id)); }; addEventListener('hashchange', linked); linked(); staying($$('main > section, main .hold, main .way'));  // an address with the mark was visited before: after a reload and after Back, the browser knows the place
for (const a of $$<HTMLAnchorElement>('a[data-job]')) a.addEventListener('click', (e) => { e.preventDefault(); shows.visit(a.dataset.job!, true); });

// ---- the slow script: two ideas, the climb and the comparison
trying($('#copies'), still); climbing($('#climb'), still); weighing($('#climb'), still); racing($('#score'), still);

// ---- the tools
adding($('#tools'), still);

// ---- copy
for (const b of $$<HTMLButtonElement>('.copy')) b.onclick = async () => { const code = $(`#${b.dataset.copy}`); try { await navigator.clipboard.writeText(code.textContent!); b.textContent = 'Copied'; } catch { getSelection()!.selectAllChildren(code); b.textContent = 'Selected'; } setTimeout(() => { b.textContent = 'Copy'; }, 1600); };

// ---- one command, from the page, in the computer
const command = $('#command'), go = $<HTMLButtonElement>('#run'), answer = $('#answer'), editable = (e: HTMLElement) => { e.setAttribute('contenteditable', 'plaintext-only'); e.spellcheck = false; if (e.contentEditable !== 'plaintext-only') e.contentEditable = 'true'; }; editable(command);
/** Runs a command and writes its result into a box. Says why when it cannot. */
async function order(text: string, box: HTMLElement, button: HTMLElement, o: { cwd?: string; first?: (m: Sandbox) => Promise<void> } = {}): Promise<Sandbox | undefined> {
  off(button, true); box.hidden = false; const why = gone ? 'You deleted the system. Put it back first, in the orange part.' : jobs ? 'The computer is deleting its files at the moment. Try again when it is done.' : ''; if (why) { box.textContent = why; off(button, false); return undefined; } let began = false; if (!vm) box.textContent = 'Starting the computer.';
  try { const m = await start(); began = true; await o.first?.(m); const t = performance.now(), r = await m.exec(text, { timeoutMs: 20_000, ...(o.cwd ? { cwd: o.cwd } : {}) }), ms = performance.now() - t, b = document.createElement('b'), out = (r.stdout + r.stderr).trimEnd(); b.textContent = r.timedOut ? 'Stopped after 20 seconds' : `Exit code ${r.exitCode}, in ${short(ms)} ms`; box.replaceChildren(b, out.length > 4000 ? `${out.slice(0, 4000)}\n(cut here)` : out || '(no output)'); return m; }
  catch (e) { box.textContent = vm ? (e as Error).message : began ? 'The computer stopped. Run it again to start a new one.' : 'The computer did not start. Try again.'; return undefined; } finally { off(button, false); }
}
const typed = (e: HTMLElement) => e.textContent!.replace(/\s+/g, ' ').trim(), onEnter = (e: HTMLElement, f: () => void) => e.addEventListener('keydown', (k) => { if (k.key === 'Enter') { k.preventDefault(); f(); } });
go.onclick = () => { if (isOff(go)) return; const text = typed(command); if (text) void order(text, answer, go); else command.focus(); }; onEnter(command, () => go.click());

// ---- a lesson. Before its first step it takes a snapshot, and a reset goes back to that.
const lesson = $$('#lesson ol > li'), own = $('#own'), said = $('#said'), reset = $<HTMLButtonElement>('#reset'), example = own.textContent!; let origin: { m: Sandbox; id: string } | undefined; editable(own); off(reset, true); reset.disabled = false;
const presses = lesson.map((li) => li.querySelector('button')!);  // one step at a time, so each result stands under its own step
lesson.forEach((li, i) => {
  const b = presses[i]!; b.onclick = async () => {
    if (presses.some(isOff)) return; const text = typed(li.querySelector('code')!); if (!text) { own.focus(); return; } mine = true; li.append(said); for (const x of presses) off(x, true); try {
      const m = await order(text, said, b, { cwd: '/root', first: async (m) => { await playing; if (origin?.m !== m) { origin = { m, id: (await m.snapshot('Lesson')).id }; for (const x of lesson) x.removeAttribute('data-done'); } } }); if (!m) return; off(reset, false);
      const has = await m.exec('cat shop.txt', { cwd: '/root' }).then((r) => r.stdout, () => ''), right = [has !== '', /^bread /m.test(has), /^coffee /m.test(has) && !/^tea /m.test(has)][i]!; li.toggleAttribute('data-done', right); if (i === 2) said.querySelector('b')!.textContent = right ? 'Right. Coffee is on the list.' : 'Not yet. The list needs coffee in place of tea.';
    } finally { for (const x of presses) off(x, false); }
  };
});
onEnter(own, () => lesson[2]!.querySelector('button')!.click());
reset.onclick = async () => { if (isOff(reset) || !origin || presses.some(isOff)) return; if (jobs || gone) { said.hidden = false; said.textContent = 'You deleted the system. Put it back first, in the orange part.'; return; } off(reset, true); try { if (origin.m !== vm) throw new Error('changed'); const r = await origin.m.restore(origin.id); own.textContent = example; reset.parentElement!.before(said); for (const x of lesson) x.removeAttribute('data-done'); said.innerHTML = `<b>Back at the first step, in ${short(r.restoreMs)} ms.</b>`; } catch { origin = undefined; said.textContent = 'The computer has changed since the lesson began. Run the first step again.'; } };

// ---- entrances
if (!still) { const io = new IntersectionObserver((l) => { let i = 0; for (const e of l) if (e.isIntersecting) { (e.target as HTMLElement).style.setProperty('--wait', `${Math.min(4, i++) * 70}ms`); e.target.classList.add('in'); io.unobserve(e.target); } }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }); for (const el of $$('[data-in]')) io.observe(el); }

// ---- the gauge, and the place in the page
const gauge = $('#gauge'), rail = $('.gauge .line'), weight = $('.gauge .weight'), sections = [...$$('main > section'), $('#floor')], FLAME = new Set(['undo', 'floor']), lists = ['.nav a', '#contents li a'].map((q) => $$<HTMLAnchorElement>(q)), STORY = ['copies', 'climb', 'score']; const glides = CSS.supports('animation-timeline: scroll()'); let pending = 0, tops: number[] = [], long = 0, room = 0, inside: Element | undefined;  // where each section begins, and the length of the page and of the line: they change only with the layout, and to ask for them in each frame costs time
for (const s of sections) if (s.id !== 'top') { const i = document.createElement('i'); i.dataset.for = s.id; rail.prepend(i); }
function where(): void {
  pending = 0; const y = scrollY; if (!glides) weight.style.setProperty('--at', `${(y / Math.max(1, long - innerHeight)) * room}px`);
  const middle = sections.findLast((s, i) => (s.matches('.sc-stop') && long - y < 3 * innerHeight ? s.getBoundingClientRect().top : tops[i]! - y) <= innerHeight / 2) ?? sections[0]!; if (middle === inside) return; inside = middle; gauge.style.setProperty('--bar-ink', FLAME.has(middle.id) ? 'var(--sc-on-accent)' : 'var(--sc-text)'); gauge.toggleAttribute('data-end', middle.id === 'floor');  // at the end the weight lies on the crew, so it is white
  const names = STORY.includes(middle.id) ? ['copies', 'agents'] : [middle.id];  // the slow script is one story, and it belongs to the agents
  for (const list of lists) { const now = names.map((n) => list.find((a) => a.getAttribute('href') === `#${n}`)).find(Boolean); for (const a of list) if (a === now) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current'); }
}
function marks(): void { long = root.scrollHeight; room = rail.clientHeight - 44; weight.style.setProperty('--room', `${room}px`); tops = sections.map((s) => s.getBoundingClientRect().top + scrollY); const max = Math.max(1, long - innerHeight); for (const i of $$('.gauge .line i[data-for]')) i.style.top = `${22 + Math.min(1, (document.getElementById(i.dataset.for!)!.getBoundingClientRect().top + scrollY) / max) * room}px`; where(); }
addEventListener('scroll', () => { if (!pending) pending = requestAnimationFrame(where); if (seen) { rested = false; clearTimeout(pause); pause = setTimeout(() => { rested = true; wake(); }, 320); wake(); } }, { passive: true });
rail.addEventListener('pointerdown', (e) => { const b = rail.getBoundingClientRect(), go = (y: number) => scrollTo({ top: clamp((y - b.top - 22) / (b.height - 44)) * (root.scrollHeight - innerHeight), behavior: 'instant' }); go(e.clientY); rail.setPointerCapture(e.pointerId); const move = (m: PointerEvent) => go(m.clientY); rail.addEventListener('pointermove', move); rail.addEventListener('pointerup', () => rail.removeEventListener('pointermove', move), { once: true }); });
for (const a of $$('#contents a')) a.addEventListener('click', () => $('#contents').hidePopover());
for (const e of [document.body, rail]) new ResizeObserver(marks).observe(e);

// ---- what the machine did
const ran = $('#ran'), tally = $('#count'); let asking = false, before = 0, latest = 0;  // an undo also takes back the counter of the machine
async function told(): Promise<void> { if (!vm || asking || document.hidden) return; asking = true; try { const now = (await vm.stats()).instructions; if (now < latest) before += latest - now; latest = now; const n = before + now; tally.textContent = `${count(n)} instructions so far`; ran.innerHTML = `Your computer ran <b>${count(n)}</b> instructions on this visit. Close the tab and it stops.`; } catch { /* it stopped */ } asking = false; }
let floorSeen = false; watch($('#floor'), (on) => { floorSeen = on; }); setInterval(() => { if (floorSeen || (seen && at > LAST)) void told(); if (seen && stage.hasAttribute('data-print') && !plates[0]!.hasAttribute('data-now') && print?.fresh()) wake(); }, 400);
