/** The page around the machine: start, snapshots with undo, clipboard, full screen and errors. */
import { attachInput, createScreen, launch, mac, missingFeatures, type Sandbox, type SandboxError, type Screen, showDesktop } from './browser.ts';
const $ = <T extends HTMLElement = HTMLButtonElement>(q: string) => document.querySelector<T>(q)!, q = new URLSearchParams(location.search);
const canvas = $<HTMLCanvasElement>('#screen'), stage = $('main'), cover = $('#cover'), list = $('#timeline ol'), note = $('#note'), typing = $<HTMLTextAreaElement>('#typing');
const live = ['#snap', '#paste', '#copy', '#keys', '#reset'].map((s) => $(s));
let vm: Sandbox | undefined, screen_: Screen | undefined, undo: string | undefined, noteTimer = 0, taken = 0, size = { width: 1024, height: 768 };
declare global { interface Window { scuba?: Sandbox; scubaScreen?: Screen } }

const state = (t: string) => { $('#state').textContent = t; };
function show(title: string, text: string, action?: { label: string; run: () => void }): void { cover.hidden = false; cover.toggleAttribute('data-over', !!vm); $('#cover h2').textContent = title; $('#cover p').textContent = text; const b = $('#cover button'); b.hidden = !action; if (action) { b.textContent = action.label; b.onclick = action.run; } }
function say(text: string, onUndo?: () => void): void { $('#note span').textContent = text; const b = $('#note button'); b.hidden = !onUndo; b.onclick = () => { note.classList.remove('on'); onUndo?.(); }; note.classList.add('on'); clearTimeout(noteTimer); noteTimer = window.setTimeout(() => note.classList.remove('on'), onUndo ? 20_000 : 3500); }
const fail = (what: string) => (e: unknown) => { const x = e as SandboxError; if (x.code !== 'exited') say(`${what} ${x.message}`); };
const enable = (on: boolean) => { for (const b of live) b.disabled = !on; };
function fit(): void {
  const r = stage.getBoundingClientRect(), k = Math.min(r.width / size.width, r.height / size.height), s = k >= 1 && k < 1.12 ? 1 : k, dpr = s * devicePixelRatio;
  canvas.style.width = `${Math.floor(size.width * s)}px`; canvas.style.height = `${Math.floor(size.height * s)}px`; canvas.style.imageRendering = Math.abs(dpr - Math.round(dpr)) < 0.01 ? 'pixelated' : 'auto';
}
function choose(): typeof size { const m = /^(\d+)x(\d+)$/.exec(q.get('size') ?? ''); if (m) return { width: Number(m[1]), height: Number(m[2]) }; const r = stage.getBoundingClientRect(), c = (v: number, a: number, b: number) => Math.max(a, Math.min(b, Math.floor(v / 8) * 8)); return { width: c(r.width, 800, 1440), height: c(r.height, 600, 900) }; }

async function start(): Promise<void> {
  const lacks = missingFeatures(); if (lacks.length) { state('Not started'); show('This browser cannot run the machine', `It lacks ${lacks.join(', ')}. Current Chrome, Edge, Firefox and Safari have all of these when the page is served with the right headers.`); return; }
  size = choose(); fit(); addEventListener('resize', fit); enable(false); list.replaceChildren(); taken = 0; state('Starting');
  const steps = { download: ['Loading the computer', 'Up to 11 MB the first time. Your browser keeps it for the next visit.'], linux: ['Starting Linux', 'The kernel is booting on an emulated RISC-V processor.'], desktop: ['Starting the desktop', 'Linux is up. The window system comes next.'] } as const; show(steps.download[0], steps.download[1]);
  delete document.documentElement.dataset.ready; delete window.scuba;
  let m: Sandbox | undefined;
  try {
    vm = undefined; m = await launch({ mode: 'desktop', ...size, ramMib: Number(q.get('ram') ?? 128), networkProxy: q.has('proxy') ? new URL(q.get('proxy')!, location.href).href.replace(/^http/, 'ws') : undefined, onCreate: (v) => { v.on((e) => { if (e.type === 'stage') show(steps[e.stage][0], steps[e.stage][1]); if (e.type === 'exit' && v === vm) stopped(e.reason, e.message); }); } });
    screen_ ??= createScreen(canvas, { report: q.has('report'), force2d: q.has('2d') }); window.scubaScreen = screen_;
    await showDesktop(screen_, m);
    screen_.onError = () => screenFailed(m!);
    vm = window.scuba = m; cover.hidden = true; state('Running'); enable(true); canvas.focus({ preventScroll: true }); document.documentElement.dataset.ready = '1';
  } catch (e) { if (m) return screenFailed(m); state('Not started'); show('The machine did not start', (e as Error).message, { label: 'Try again', run: () => void start() }); }
}
function screenFailed(m: Sandbox): void {
  const running = vm === m;
  vm = undefined; delete window.scuba; delete document.documentElement.dataset.ready; enable(false); screen_?.close(); m.kill();
  state(running ? 'Stopped' : 'Not started');
  // The failed worker owns the canvas. Reload for a new one.
  show(running ? 'The screen stopped.' : 'The screen did not start.', 'Start a new computer in this tab.', { label: 'Try again', run: () => location.reload() });
}
function stopped(reason: string, message?: string): void { if (reason === 'killed') return; enable(false); vm?.kill(); vm = undefined; state('Stopped'); const why: Record<string, string> = { poweroff: 'Linux powered off.', reboot: 'Linux asked for a reboot.', panic: 'The Linux kernel stopped with an error.', fault: 'The emulator stopped with an error.' }; show('The machine stopped', `${why[reason] ?? reason} ${reason === 'panic' || reason === 'fault' ? (message ?? '').slice(-300) : 'Its files and snapshots are gone.'}`, { label: 'Start a new one', run: () => void start() }); }

const current = (id?: string) => { for (const b of list.querySelectorAll('button')) if (b.dataset.id === id) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); };
async function snapshot(): Promise<void> {
  const s = await vm!.snapshot(`Snapshot ${++taken}`), li = document.createElement('li'), b = document.createElement('button'), time = new Date(s.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  b.type = 'button'; b.dataset.id = s.id; b.textContent = time; b.title = `Go back to ${time}`; b.setAttribute('aria-label', b.title); b.onclick = () => void goTo(s.id, time).catch(fail('Could not go back.')); li.append(b); list.append(li); current(s.id); li.scrollIntoView({ inline: 'end', block: 'nearest' }); say(`Snapshot taken in ${Math.max(1, Math.round(s.tookMs))} ms.`);
}
async function goTo(id: string, time: string): Promise<void> {
  const before = await vm!.snapshot('Before going back'); if (undo) await vm!.deleteSnapshot(undo); undo = before.id;
  const r = await vm!.restore(id); current(id); canvas.focus({ preventScroll: true });
  say(`Back at ${time}, in ${Math.max(1, Math.round(r.restoreMs))} ms.`, () => void vm!.restore(before.id).then(() => { current(); say('Returned to where you were.'); }, fail('Could not undo.')));
}
const paste = (t: string) => vm?.paste(t).catch(fail('Could not paste.'));
const copy = async () => { const t = await vm!.getClipboard(); if (!t) { say('The machine has nothing on its clipboard. Select or copy text there first.'); return; } await navigator.clipboard.writeText(t); say(`Copied ${t.length} characters from the machine.`); };
$('#snap').onclick = () => void snapshot().catch(fail('Could not take a snapshot.'));
$('#paste').onclick = () => void navigator.clipboard.readText().then((t) => { canvas.focus(); if (t) void paste(t); else say('Your clipboard has no text.'); }, () => say('The browser did not allow reading the clipboard.'));
$('#copy').onclick = () => void copy().catch(fail('Could not copy.'));
$('#reset').onclick = () => { const n = list.children.length, d = $<HTMLDialogElement>('#confirm'); $('#confirm p').textContent = `This deletes every file you changed${n ? ` and ${n} snapshot${n > 1 ? 's' : ''}` : ''}. It cannot be undone.`; d.showModal(); d.onclose = () => { if (d.returnValue === 'yes') { const old = vm; vm = undefined; old?.kill(); void start(); } d.returnValue = ''; }; };
$('#full').onclick = async () => { if (document.fullscreenElement) return document.exitFullscreen(); await document.documentElement.requestFullscreen(); await (navigator as { keyboard?: { lock?: () => Promise<void> } }).keyboard?.lock?.().catch(() => { }); canvas.focus(); };  // Ctrl+W and similar keys then reach the guest, in Chromium
document.addEventListener('fullscreenchange', () => { $('#full').textContent = document.fullscreenElement ? 'Leave full screen' : 'Full screen'; });
canvas.addEventListener('focus', () => { if (vm) state(`${mac ? 'Ctrl+Option+Q' : 'Ctrl+Alt+Q'} frees the keyboard`); }); canvas.addEventListener('blur', () => { if (vm) state('Running'); });
attachInput(canvas, () => vm, { onPaste: (t) => void paste(t), onCopy: () => void copy().catch(fail('Could not copy.')), onRelease: () => { canvas.blur(); const u = $('#note button'); if (note.classList.contains('on') && !u.hidden) { u.focus(); return; } $('#snap').focus(); say('Keyboard released. Click the desktop to type into it again.'); } });  // Undo is then one key away
$('#keys').onclick = () => typing.focus();  // phones: a real text field brings up the on-screen keyboard
let composed = '', typed = Promise.resolve();
/** Changes the text that the last call typed into `text`, one after the other. */
const retype = (back: number, text: string) => { typed = typed.then(async () => { for (; back > 0; back--) await vm?.key('Backspace'); if (text) await vm?.type(text); }).catch(fail('Could not type that.')); };
typing.addEventListener('beforeinput', (e) => {
  if (e.inputType === 'insertCompositionText') { const t = e.data ?? ''; let same = 0; while (same < composed.length && composed[same] === t[same]) same++; retype(composed.length - same, t.slice(same)); composed = t; return; }  // it holds the whole word each time, and cannot be cancelled
  e.preventDefault(); if (e.inputType === 'deleteContentBackward') retype(1, ''); else retype(0, e.inputType === 'insertLineBreak' ? '\n' : e.data ?? '');
});
typing.addEventListener('compositionend', () => { composed = ''; typing.value = ''; });
typing.addEventListener('keydown', (e) => { if (e.key === 'Backspace' && !typing.value) { e.preventDefault(); retype(1, ''); } });  // an empty field has nothing to delete, so some keyboards send no input event
const facts = $('#facts'), mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
async function fill(): Promise<void> { if (!vm || !facts.matches(':popover-open')) return; const s = await vm.stats(), rows: Array<[string, string]> = [['Time to desktop', `${(vm.boot_.bootMs / 1000).toFixed(2)} s`], ['Speed when busy', `${s.mips} million instructions/s`], ['Memory', `${s.ramMib} MB`], ['Screen', `${size.width} × ${size.height}, ${screen_?.kind}`], ['Downloaded', mb(s.disk.fetchedBytes)], ['Disk written', mb(s.counters.overlayBytes!)], ['Snapshots', mb(s.snapshotBytes)], ['Network', q.has('proxy') ? 'Through your proxy' : 'None']]; $('#facts dl').replaceChildren(...rows.flatMap(([k, v]) => { const t = document.createElement('dt'), d = document.createElement('dd'); t.textContent = k; d.textContent = v; return [t, d]; })); setTimeout(() => void fill(), 1000); }
facts.addEventListener('toggle', () => void fill());
void start();
