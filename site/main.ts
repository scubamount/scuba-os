/** The page around the machine: it takes the computer apart as you scroll, and lets you use it, break it and put it back. */
import { attachInput, createScreen, launch, mac, missingFeatures, type Sandbox } from '../web/src/browser.ts';
import { compose, SIZE } from './scene.ts';
declare const SCALE: number;  // milliseconds across the bars, set by the build
declare global { interface Window { scuba?: Sandbox } }
const $ = <T extends Element = HTMLElement>(q: string) => document.querySelector<T>(q)!, $$ = <T extends Element = HTMLElement>(q: string) => [...document.querySelectorAll<T>(q)];
const root = document.documentElement, still = root.classList.contains('still'), phone = matchMedia('(max-width: 760px), (max-aspect-ratio: 1/1)'), touch = matchMedia('(pointer: coarse)');
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v)), win = (p: number, a: number, b: number) => clamp((p - a) / (b - a)), sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const across = (t: number) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2), mix = (a: number, b: number, t: number) => a + (b - a) * t, count = (n: number) => Math.round(n).toLocaleString('en-US'), short = (ms: number) => (ms < 10 ? ms.toFixed(1) : count(ms));
const watch = (el: Element, f: (on: boolean) => void, o: IntersectionObserverInit = {}) => new IntersectionObserver((l) => f(l.at(-1)!.isIntersecting), o).observe(el);

// ---- the machine
const machine = $('#machine'), live = $('#live'), use = $<HTMLButtonElement>('#use'), done = $<HTMLButtonElement>('#done'), stage = $('#top');
let vm: Sandbox | undefined, starting: Promise<Sandbox> | undefined, detach: (() => void) | undefined, busy = false, onStage = true, playing: Promise<void> | undefined, canvas: HTMLCanvasElement | undefined;
const status = (t: string, on = false) => { live.textContent = t; live.toggleAttribute('data-on', on); };
function start(): Promise<Sandbox> {
  return starting ??= (async () => {
    const lacks = missingFeatures(); if (lacks.length) { status('This browser cannot run it here'); throw new Error(`This browser lacks ${lacks.join(', ')}.`); }
    status('Starting Linux'); canvas = document.createElement('canvas'); canvas.setAttribute('aria-label', 'The screen of the computer'); canvas.setAttribute('role', 'application'); machine.append(canvas); const screen = createScreen(canvas);
    const m = await launch({ mode: 'desktop', ...SIZE, onCreate: (v) => screen.attach(v) }), ms = m.boot_.bootMs; status(`Started in ${count(ms)} ms, in this tab`, true); yours(ms);
    m.on((e) => { if (e.type === 'exit' && e.reason !== 'killed') { status('The computer stopped. Reload to start it again.'); vm = undefined; leave(); } });
    await compose(m).catch(() => {}); machine.setAttribute('data-live', ''); vm = window.scuba = m; $('#whole').textContent = 'It never stopped'; $('#whole-text').textContent = 'The computer kept running while it was in pieces. Click its screen and type something.'; void play(); return m;
  })().catch((e: unknown) => { if (!live.textContent!.includes('cannot')) status('The computer did not start'); throw e; });
}
/** Types like a person, until somebody else needs the computer. */
const free = () => !!vm && !busy && !detach && onStage && !document.hidden && !still;
const LINES = ['sh hello.sh', 'cat shop.txt', 'free -m | head -2', 'clear', 'uname -srm', 'awk -f total.awk shop.txt', 'ls', 'clear']; let next = 0;
function play(): Promise<void> {
  return playing ??= (async () => { await sleep(1200); while (free()) { const l = LINES[next++ % LINES.length]!; for (const c of l) { await vm!.type(c); await sleep(70 + Math.random() * 60); } await sleep(160); await vm!.type('\n'); await sleep(l === 'clear' ? 300 : 2200); } })().catch(() => {}).finally(() => { playing = undefined; });
}
async function enter(): Promise<void> {
  if (detach) return; use.disabled = true; if (!vm) use.textContent = 'Starting';
  try { const m = await start(); if (touch.matches) { use.hidden = true; return; } busy = true; await playing; busy = false;
    detach = attachInput(canvas!, () => vm, { onPaste: (t) => void m.paste(t).catch(() => {}), onCopy: () => void m.getClipboard().then((t) => navigator.clipboard.writeText(t)).catch(() => {}), onRelease: leave });
    canvas!.tabIndex = 0; canvas!.focus({ preventScroll: true }); machine.setAttribute('data-using', ''); done.hidden = false; $('#keys').textContent = mac ? 'Ctrl+Option+Q' : 'Ctrl+Alt+Q'; wake();
  } catch (e) { status((e as Error).message); } finally { use.disabled = false; use.textContent = 'Use the computer'; }
}
function leave(): void { if (!detach) return; const had = document.activeElement === canvas; detach(); detach = undefined; canvas!.blur(); canvas!.removeAttribute('tabindex'); machine.removeAttribute('data-using'); done.hidden = true; if (had) use.focus({ preventScroll: true }); wake(); setTimeout(() => { if (free()) void play(); }, 4000); }
use.onclick = () => void enter(); done.onclick = leave;
machine.addEventListener('click', () => { if (!detach && machine.closest('#slot-top') && open_ < 0.05) void enter(); });
if (touch.matches) use.textContent = 'Start the computer';
// The first screen paints first. Then a computer with room for it gets the machine without a click.
const saves = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
if (!touch.matches && !saves) addEventListener('load', () => setTimeout(() => void start().catch(() => {}), 900));
else status('Ready to start');

// ---- the stage
const pin = $('.stage .pin'), rig = $('#rig'), intro = $('#intro'), ORDER = ['screen', 'linux', 'processor', 'memory', 'disk'], plates = ORDER.map((n) => $(`.plate[data-part=${n}]`)), corners = plates.map((p) => p.querySelector('.corner')!), texts = $$('#parts li');
const NS = 'http://www.w3.org/2000/svg', leads = ORDER.map((n) => { const g = document.createElementNS(NS, 'g'), li = $(`#parts [data-part=${n}]`); g.innerHTML = '<line/><circle r="4"/><text></text><text class="n"></text>'; g.querySelectorAll('text')[0]!.textContent = li.querySelector('h2')!.textContent!.replace('The ', '').replace(/^./, (c) => c.toUpperCase()); g.querySelectorAll('text')[1]!.textContent = li.querySelector('.fact')!.textContent; $('#leads').append(g); return g; });
let open_ = 0, at = 0, flat = 0, px = 0, py = 0, tx = 0, ty = 0, frame = 0, last = 0, seen = true;
const unit = () => (phone.matches ? innerWidth / 390 : Math.min(innerWidth / 1440, innerHeight / 900, 1.333)), progress = (el: HTMLElement) => clamp(-el.getBoundingClientRect().top / Math.max(1, el.offsetHeight - innerHeight));
const FIRST = 0.24, STEP = 0.128, LAST = 0.9;
function pose(now: number): void {
  frame = 0; const dt = Math.min(0.1, (now - last) / 1000 || 0.016); last = now;
  const p = still ? 0 : progress(stage), ease = (x: number, to: number, tau: number) => { const v = x + (to - x) * (1 - Math.exp(-dt / tau)); return Math.abs(to - v) < 0.0004 ? to : v; };
  at = ease(at, p, 0.09); flat = ease(flat, detach ? 1 : 0, 0.07); px = ease(px, tx, 0.18); py = ease(py, ty, 0.18);
  if (detach && !still && p > 0.05 && p < LAST + 0.04) leave();
  const u = unit(), small = phone.matches, o = still ? 0 : across(win(at, 0.05, 0.22)) * (1 - across(win(at, LAST - 0.02, LAST + 0.06))), ending = win(at, LAST, LAST + 0.05); open_ = o;
  const w = ORDER.map((_, k) => { const a = FIRST + k * STEP; return still ? 0 : across(win(at, a - 0.03, a + 0.015)) * (1 - across(win(at, a + STEP - 0.03, a + STEP + 0.015))); });
  const gap = mix(small ? 7 : 12, small ? 92 : 172, o), lift = small ? 62 : 120, h = plates[0]!.offsetHeight;
  const cx = mix(rig.offsetLeft, small ? innerWidth / 2 : innerWidth * 0.565, o), cy = mix(rig.offsetTop, small ? innerHeight * 0.37 : innerHeight * 0.52, o);
  const k = (1 - o) * (1 - flat), scale = mix(mix(1, Math.min(960 / plates[0]!.offsetWidth, small ? 1 : 1.07), flat), small ? 0.68 : 0.6, o);
  rig.style.transform = `perspective(${(small ? 1100 : 2600) * u}px) translate3d(${cx - rig.offsetLeft}px, ${cy - rig.offsetTop + ending * (small ? 0 : -46 * u)}px, 0) scale(${scale}) rotateX(${mix((small ? 4 : 5) * k - py * 3 * k, 56, o)}deg) rotateY(${((small ? -7 : -12) + px * 5) * k}deg) rotateZ(${mix(0, -38, o)}deg)`;
  plates.forEach((el, i) => { let z = (2 - i) * gap; if (o < 1) z = mix(-i * gap, z, o); let y = 0; w.forEach((v, f) => { z += v * (i < f ? lift : i > f ? -lift * 0.7 : 0) - v * (2 - f) * gap * 0.35; if (i === f) y = v * h * 0.34; }); el.style.transform = `translate3d(0, ${y}px, ${z * u}px)`; el.toggleAttribute('data-now', w[i]! > 0.5); const over = Math.max(0, ...w.map((v, f) => (i < f ? v : 0))); el.style.opacity = String(1 - over * 0.72); });
  const gone = still ? 0 : win(at, 0.035, 0.1); intro.style.opacity = String(1 - gone); intro.style.transform = gone ? `translateY(${-gone * 60 * u}px)` : ''; intro.style.visibility = gone >= 1 ? 'hidden' : '';
  if (!still) texts.forEach((el, i) => { const v = i < 5 ? w[i]! : ending; el.style.opacity = String(win(v, 0.5, 1)); el.style.transform = `translateY(${(1 - v) * 26}px)`; el.style.visibility = v > 0.01 ? 'visible' : 'hidden'; });
  const line = small ? 0 : win(o, 0.75, 1); if (line) { const c = corners.map((x) => x.getBoundingClientRect()), b = pin.getBoundingClientRect(), x2 = Math.min(Math.max(...c.map((r) => r.left)) + 34 * u, innerWidth - 190); let floor = -99; c.map((r, i) => [r.top - b.top, i] as const).sort((a, z) => a[0] - z[0]).forEach(([y, i]) => { const g = leads[i]!, yy = Math.max(y, floor + 40); floor = yy; const l = g.firstElementChild!; for (const [n, v] of [['x1', c[i]!.left], ['y1', y], ['x2', x2], ['y2', yy]] as const) l.setAttribute(n, String(v)); g.children[1]!.setAttribute('cx', String(c[i]!.left)); g.children[1]!.setAttribute('cy', String(y)); for (const [t, d] of [[2, -2], [3, 15]] as const) { g.children[t]!.setAttribute('x', String(x2 + 10)); g.children[t]!.setAttribute('y', String(yy + d)); } g.style.opacity = String(line); g.toggleAttribute('data-now', w[i]! > 0.5); }); } else for (const g of leads) g.style.opacity = '0';
  machine.classList.toggle('slot-ready', o < 0.05 && !detach);
  if (seen && (at !== p || flat !== (detach ? 1 : 0) || px !== tx || py !== ty)) wake();
}
function wake(): void { if (!frame) { frame = requestAnimationFrame(pose); } }
watch(stage, (on) => { seen = onStage = on; if (on) { slot('#slot-top'); wake(); if (free()) void play(); } else leave(); });
addEventListener('resize', () => { wake(); draw(true); });
if (!still && matchMedia('(hover: hover)').matches) stage.addEventListener('pointermove', (e) => { tx = (e.clientX / innerWidth) * 2 - 1; ty = (e.clientY / innerHeight) * 2 - 1; if (open_ < 1) wake(); }, { passive: true });
/** The one screen of the one machine moves to the section that needs it. */
function slot(q: string): void { const s = $(q); if (machine.parentElement !== s) s.append(machine); }
watch($('#undo'), (on) => { if (on) { leave(); slot('#slot-undo'); } else if (seen) slot('#slot-top'); }, { rootMargin: '40% 0px' });
void Promise.race([document.fonts.ready, sleep(1200)]).then(() => { pose(performance.now()); root.classList.add('go'); });

// ---- speed
const chart = $('#chart'); let k = 1;
function run(): void { chart.classList.remove('run'); chart.classList.add('hold'); void chart.offsetWidth; chart.classList.add('run'); chart.classList.remove('hold'); }
if (!still) { chart.classList.add('hold'); watch(chart, (on) => { if (on && chart.classList.contains('hold')) setTimeout(run, 350); }, { threshold: 0.45 }); }
$('#again').onclick = run;
/** The visitor's own start gets a bar on the same ruler. A slow start makes the ruler longer. */
function yours(ms: number): void { const li = $('#yours'), top = Math.ceil(ms / SCALE) * SCALE; k = SCALE / top; chart.style.setProperty('--k', String(k)); li.style.setProperty('--desktop', String(ms / SCALE)); li.style.setProperty('--desktop-ms', `${ms}ms`); li.querySelector('b')!.textContent = `${count(ms)} ms`; li.hidden = false; $$('.ruler span').forEach((s, i, l) => { s.textContent = `${(top / 5) * i}${i === l.length - 1 ? ' ms' : ''}`; }); }

// ---- undo
const wreck = $<HTMLButtonElement>('#wreck'), back = $<HTMLButtonElement>('#back'), result = $('#result'); let saved = '';
async function terminal(m: Sandbox): Promise<void> {
  const find = async () => (await m.windows()).find((w) => w.title === 'st'); let w = await find();
  if (!w) { await m.exec('DISPLAY=:0 setsid st -g 58x12 > /dev/null 2>&1 &'); for (let i = 0; i < 40 && !w; i++) { await sleep(50); w = await find(); } }
  if (w) await m.click(Math.max(20, w.x + 60), Math.max(4, w.y - 12)); await m.key('ctrl+c');
}
wreck.onclick = async () => {
  wreck.disabled = true; try {
    if (!vm) result.textContent = 'Starting the computer.'; const m = await start(); busy = true; await playing; saved = (await m.snapshot('Before the crash')).id; await terminal(m);
    for (const c of 'rm -rf /*') { await m.type(c); await sleep(still ? 0 : 60); } result.textContent = 'Deleting every file.'; await m.type('\n'); await m.waitForIdle({ quietMs: 700, timeoutMs: 30_000 }).catch(() => {}); await m.type('ls\n'); await m.waitForIdle({ quietMs: 200, timeoutMs: 3000 }).catch(() => {});
    result.innerHTML = '<b>It is gone.</b><br>The terminal cannot even find <code>ls</code>.'; back.disabled = false; back.focus({ preventScroll: true });
  } catch (e) { result.textContent = (e as Error).message; wreck.disabled = false; busy = false; }
};
back.onclick = async () => { back.disabled = true; try { const r = await vm!.restore(saved); result.innerHTML = `<b>Back in ${short(r.restoreMs)} ms.</b><br>${count(r.pages)} pages of memory and the whole disk, as they were.`; void vm!.deleteSnapshot(saved); } catch (e) { result.textContent = (e as Error).message; } busy = false; wreck.disabled = false; };

// ---- size
const size = $('#size'), sheet = $<HTMLCanvasElement>('#squares'), groups = sheet.dataset.squares!.split(' ').map(Number), total = groups.reduce((a, b) => a + b), INK = ['#ffc629', '#e9f3f2', '#d98a6a', '#7fc4c6', '#2f8390'], WHEN = [[0.02, 0.09], [0.09, 0.16], [0.16, 0.23], [0.25, 0.46], [0.48, 0.86]]; let drawn = -1, near = false;
function draw(force = false): void {
  if (!near && !force) return; const p = still ? 1 : clamp((innerHeight * 0.55 - size.getBoundingClientRect().top) / (size.offsetHeight - innerHeight * 0.45)), n = groups.map((g, i) => Math.round(g * win(p, WHEN[i]![0], WHEN[i]![1]))), sum = n.reduce((a, b) => a + b); $$('#bill div').forEach((d, i) => d.toggleAttribute('data-in-now', i < 5 ? p > WHEN[i]![0] || still : sum === total)); if (sum === drawn && !force) return; drawn = sum;
  const b = sheet.getBoundingClientRect(), d = Math.min(3, devicePixelRatio), W = Math.round(b.width * d), H = Math.round(b.height * d); if (W < 9 || H < 9) return; if (sheet.width !== W || sheet.height !== H) { sheet.width = W; sheet.height = H; }
  let c = Math.floor(Math.sqrt((W * H) / total)); while (Math.floor(W / c) * Math.floor(H / c) < total) c--; const cols = Math.floor(W / c), g = Math.max(1, Math.round(c * 0.16)), x = sheet.getContext('2d')!; x.clearRect(0, 0, W, H);
  let i = 0; const lay = (upto: number, ink: string) => { x.fillStyle = ink; for (; i < upto; i++) x.fillRect((i % cols) * c, Math.floor(i / cols) * c, c - g, c - g); }; let end = 0; groups.forEach((all, j) => { lay(end + n[j]!, INK[j]!); end += all; lay(end, '#164350'); });
}
watch(size, (on) => { near = on; draw(true); }, { rootMargin: '50% 0px' });

// ---- agents
const steps = $$<HTMLButtonElement>('.calls button'), picture = $<HTMLImageElement>('#seen'); let step = 0, timer = 0, held = false;
function show(i: number): void { step = i; steps.forEach((b, j) => { if (i === j) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); }); picture.src = `assets/agent-${i}.webp`; }
const tick = () => { clearTimeout(timer); timer = window.setTimeout(() => { if (!held && !document.hidden) show((step + 1) % steps.length); tick(); }, step === steps.length - 1 ? 5200 : 2600); };
steps.forEach((b, i) => { b.onclick = () => { show(i); held = true; }; });
const session = $('#session'); session.addEventListener('pointerenter', () => { held = true; }); session.addEventListener('pointerleave', () => { held = false; }); session.addEventListener('focusin', () => { held = true; }); session.addEventListener('focusout', () => { held = false; });
if (!still) watch(session, (on) => { if (on) { steps.forEach((_, i) => { new Image().src = `assets/agent-${i}.webp`; }); tick(); } else clearTimeout(timer); }, { threshold: 0.3 });

// ---- copy
for (const b of $$<HTMLButtonElement>('.copy')) b.onclick = async () => { const code = $(`#${b.dataset.copy}`); try { await navigator.clipboard.writeText(code.textContent!); b.textContent = 'Copied'; } catch { getSelection()!.selectAllChildren(code); b.textContent = 'Selected'; } setTimeout(() => { b.textContent = 'Copy'; }, 1600); };

// ---- one command, from the page, in the computer
const command = $('#command'), go = $<HTMLButtonElement>('#run'), answer = $('#answer'); command.setAttribute('contenteditable', 'plaintext-only'); command.spellcheck = false; if (command.contentEditable !== 'plaintext-only') command.contentEditable = 'true';
go.onclick = async () => {
  const text = command.textContent!.replace(/\s+/g, ' ').trim(); if (!text) { command.focus(); return; } go.disabled = true; answer.hidden = false; if (!vm) answer.textContent = 'Starting the computer.';
  try { const m = await start(), t = performance.now(), r = await m.exec(text, { timeoutMs: 20_000 }), ms = performance.now() - t, b = document.createElement('b'), out = (r.stdout + r.stderr).trimEnd(); b.textContent = r.timedOut ? 'Stopped after 20 seconds' : `Exit code ${r.exitCode}, in ${short(ms)} ms`; answer.replaceChildren(b, out.length > 4000 ? `${out.slice(0, 4000)}\n(cut here)` : out || '(no output)'); }
  catch (e) { answer.textContent = (e as Error).message; } finally { go.disabled = false; }
};
command.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } });

// ---- entrances
if (!still) { const io = new IntersectionObserver((l) => { let i = 0; for (const e of l) if (e.isIntersecting) { (e.target as HTMLElement).style.setProperty('--wait', `${Math.min(4, i++) * 70}ms`); e.target.classList.add('in'); io.unobserve(e.target); } }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }); for (const el of $$('[data-in]')) io.observe(el); }

// ---- the gauge, and the ink of the header
const gauge = $('#gauge'), rail = $('.gauge .line'), sections = [...$$('main > section'), $('#floor')], DARK = new Set(['undo', 'size', 'agents', 'floor']), GROUND: Record<string, string> = { top: '--surface', speed: '--shallow', undo: '--teal', size: '--deep', agents: '--floor', start: '--octopus', limits: '--surface', floor: '--floor' }; let quiet = 0, pending = 0;
for (const s of sections) if (s.id !== 'top') { const i = document.createElement('i'); i.dataset.for = s.id; rail.prepend(i); }
function where(): void {
  pending = 0; const max = root.scrollHeight - innerHeight, room = rail.clientHeight - 44; gauge.style.setProperty('--at', `${(scrollY / Math.max(1, max)) * room}px`);
  let top = sections[0]!, middle = sections[0]!; for (const s of sections) { const y = s.getBoundingClientRect().top; if (y <= 32) top = s; if (y <= innerHeight / 2) middle = s; }
  const ink = (s: HTMLElement) => (DARK.has(s.id) ? 'var(--foam)' : 'var(--ink)'), bar = $('.bar'); bar.toggleAttribute('data-dark', DARK.has(top.id)); bar.style.setProperty('--bar-ink', ink(top)); bar.style.setProperty('--bar-ground', `var(${GROUND[top.id]})`); bar.style.setProperty('--bar-back', top.id === 'top' ? 'transparent' : `var(${GROUND[top.id]})`); bar.style.setProperty('--bar-live', top.id === 'start' ? 'var(--ink)' : 'var(--octopus)'); gauge.style.setProperty('--bar-ink', ink(middle)); $('#where').textContent = middle.dataset.label ?? 'The end';
  for (const a of $$('#contents li a')) if (a.getAttribute('href') === `#${middle.id}`) a.setAttribute('aria-current', 'location'); else a.removeAttribute('aria-current');
}
function marks(): void { const max = Math.max(1, root.scrollHeight - innerHeight), room = rail.clientHeight - 44; for (const i of $$('.gauge .line i[data-for]')) i.style.top = `${22 + Math.min(1, (document.getElementById(i.dataset.for!)!.getBoundingClientRect().top + scrollY) / max) * room}px`; where(); }
addEventListener('scroll', () => { if (!pending) pending = requestAnimationFrame(() => { where(); draw(); }); if (seen) wake(); gauge.dataset.on = ''; clearTimeout(quiet); quiet = window.setTimeout(() => delete gauge.dataset.on, 1400); }, { passive: true });
rail.addEventListener('pointerdown', (e) => { const b = rail.getBoundingClientRect(), go = (y: number) => scrollTo({ top: clamp((y - b.top - 22) / (b.height - 44)) * (root.scrollHeight - innerHeight), behavior: 'instant' }); go(e.clientY); rail.setPointerCapture(e.pointerId); const move = (m: PointerEvent) => go(m.clientY); rail.addEventListener('pointermove', move); rail.addEventListener('pointerup', () => rail.removeEventListener('pointermove', move), { once: true }); });
for (const a of $$('#contents a')) a.addEventListener('click', () => $('#contents').hidePopover());
new ResizeObserver(marks).observe(document.body);

// ---- what the machine did
const ran = $('#ran'), tally = $('#count'); let asking = false;
async function told(): Promise<void> { if (!vm || asking || document.hidden) return; asking = true; try { const n = (await vm.stats()).instructions; tally.textContent = `${count(n)} instructions so far`; ran.innerHTML = `Your computer ran <b>${count(n)}</b> instructions on this visit. Close the tab and it is gone.`; } catch { /* it stopped */ } asking = false; }
let floorSeen = false; watch($('#floor'), (on) => { floorSeen = on; }); setInterval(() => { if (floorSeen || (seen && at > 0.85)) void told(); }, 400);
