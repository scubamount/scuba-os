/** Maps browser input to guest evdev events. The canvas must have focus for keys. */
import { CODE } from './keys.ts';
import type { Sandbox } from './sandbox.ts';
type Ev = [number, number, number, number];
/** Bit in `PointerEvent.buttons`, and the guest's button. */
const BUTTONS = [[1, 0x110], [2, 0x111], [4, 0x112]] as const, PAD = /^Numpad(\d|Decimal)$/, POINT: Record<string, string> = { '.': 'Period', ',': 'Comma' };
export const mac = /Mac|iP(hone|ad)/.test(navigator.platform);
export interface InputHooks { onPaste(text: string): void; onCopy(): void; onRelease(): void }
/** Returns a function that removes the listeners. */
export function attachInput(el: HTMLCanvasElement, vm: () => Sandbox | undefined, hooks: InputHooks): () => void {
  const stop = new AbortController(), on = <K extends keyof HTMLElementEventMap>(t: K, f: (e: HTMLElementEventMap[K]) => void) => el.addEventListener(t, f, { signal: stop.signal, passive: false });
  const send = (ev: Ev[]) => vm()?.input(ev), down = new Map<string, number>(); let move: PointerEvent | undefined, raf = 0, wheel = 0, held = 0;
  // The browser has applied Num Lock to `key`, and the guest has a Num Lock of its own. So a keypad key goes out as what it means. Shift can change that while the key is down, so `down` has what was sent.
  const code = (e: KeyboardEvent) => CODE.get(!PAD.test(e.code) ? e.code : /^\d$/.test(e.key) ? `Digit${e.key}` : POINT[e.key] ?? e.key);
  // With Shift, the guest would make `$` or `>` of a digit or a point. So its Shift is up while such a key goes down.
  const strike = (e: KeyboardEvent, c: number, v: number) => { const up = PAD.test(e.code) && e.key.length === 1 ? ['ShiftLeft', 'ShiftRight'].flatMap((k) => down.get(k) ?? []) : []; send([...up.map((s): Ev => [0, 1, s, 0]), [0, 1, c, v], ...up.map((s): Ev => [0, 1, s, 1])]); };
  const releaseAll = () => { if (down.size) send([...down.values()].map((c): Ev => [0, 1, c, 0])); down.clear(); };
  const pos = (e: PointerEvent): Ev[] => { const r = el.getBoundingClientRect(), s = (v: number, m: number) => Math.min(32767, Math.max(0, Math.round((v / m) * 32767))); return [[1, 3, 0, s(e.clientX - r.left, r.width)], [1, 3, 1, s(e.clientY - r.top, r.height)]]; };
  const flush = () => { cancelAnimationFrame(raf); raf = 0; if (move) send(pos(move)); move = undefined; };
  on('keydown', (e) => {
    if (e.ctrlKey && e.altKey && e.code === 'KeyQ') { e.preventDefault(); releaseAll(); hooks.onRelease(); return; }
    if ((mac ? e.metaKey : e.ctrlKey && e.shiftKey) && e.code === 'KeyV') { releaseAll(); return; }  // the browser then fires a paste event
    e.preventDefault(); if (mac && e.metaKey && e.code === 'KeyC') { hooks.onCopy(); return; }
    const c = down.get(e.code) ?? code(e); if (c === undefined) return; if (!down.has(e.code)) { down.set(e.code, c); strike(e, c, 1); } else if (e.repeat) strike(e, c, 2);
  });
  on('keyup', (e) => { e.preventDefault(); if (e.key === 'Meta') { releaseAll(); return; } const c = down.get(e.code); if (c !== undefined && down.delete(e.code)) send([[0, 1, c, 0]]); });  // macOS sends no keyup while Cmd is held
  on('blur', releaseAll);
  document.addEventListener('paste', (e) => { if (document.activeElement !== el) return; e.preventDefault(); const t = e.clipboardData?.getData('text/plain'); if (t) hooks.onPaste(t); }, { signal: stop.signal });
  // With one button down, a browser reports a second one as a move. So every event compares all buttons.
  const press = (e: PointerEvent, now: number) => { const ch = BUTTONS.filter(([bit]) => (now ^ held) & bit); if (!ch.length) return; move = e; flush(); send(ch.map(([bit, c]): Ev => [1, 1, c, now & bit ? 1 : 0])); held = now; };
  on('pointermove', (e) => { press(e, e.buttons); move = e; if (!raf) raf = requestAnimationFrame(flush); });
  on('pointerdown', (e) => { e.preventDefault(); el.focus({ preventScroll: true }); el.setPointerCapture(e.pointerId); press(e, e.buttons); });
  on('pointerup', (e) => press(e, e.buttons)); on('pointercancel', (e) => { press(e, 0); e.preventDefault(); });
  on('contextmenu', (e) => e.preventDefault());
  on('wheel', (e) => { e.preventDefault(); wheel += e.deltaMode ? e.deltaY * 40 : e.deltaY; const n = Math.trunc(wheel / 60); if (n) { wheel -= n * 60; send([[1, 2, 8, Math.max(-5, Math.min(5, -n))]]); } });
  return () => { stop.abort(); releaseAll(); cancelAnimationFrame(raf); };
}
