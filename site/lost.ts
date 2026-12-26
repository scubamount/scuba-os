/** The page for a wrong address. A diver with the mask of Scuba OS looks for it, and rows of the picture slip like on a screen without a signal. In a wide window, lines run from the mask over the large words. Without this script, and until the browser has built the drawing, there is a still print. */
import { cells, diver } from './brand/diver.js';
declare const GLYPH: string;  // the computer on the mask, set by the build
const box = document.querySelector<HTMLElement>('.diver')!, words = document.querySelector('h1')!, canvas = document.createElement('canvas'), front = document.createElement('canvas'), still = matchMedia('(prefers-reduced-motion: reduce)'), from = performance.now(), one = diver(canvas, (works) => { if (works !== false) begin(); }); let begin = (): void => {};
if (one) {
  front.className = 'over'; front.setAttribute('aria-hidden', 'true'); box.append(canvas); box.after(front); const live = (on: boolean) => { box.classList.toggle('live', on); front.hidden = !on; }; canvas.addEventListener('webglcontextlost', () => live(false)); one.sign(GLYPH); const rest = { yaw: 0.16, pitch: 0.02 }, look = { ...rest }, now = { ...rest, open: still.matches ? 1 : 0, slip: 0 }; let seed = 1, frame = 0, last = 0, begun = false;
  const draw = () => {
    if (one.ready === false) return;
    const b = box.getBoundingClientRect(), top = words.getBoundingClientRect().top, right = Math.max(...[...words.children].map((l) => { const r = document.createRange(); r.selectNodeContents(l); return r.getBoundingClientRect().right; })), { cell: c, width, height } = cells(canvas, b.width, b.height), low = top - b.top, wide = b.width > b.height;
    // The mask is as large as the room above the words allows. Where the words lie, and under them, the print is carbon. In a low window the diver stands beside the words.
    const beside = wide && b.height < 440, zoom = !wide ? Math.min((2.5 * b.width) / b.height, (1.9 * low) / b.height) : Math.min(1.5, (1.22 * b.width) / b.height, beside ? 9 : Math.max(1.1, ((low - 36) / b.height - 0.035) / 0.257)), eye = !wide ? Math.min(0.3, (0.52 * low) / b.height) : beside ? 0.235 : 0.035 + 0.12 * zoom;
    const pose = { width, height, zoom, at: [!wide ? 0.5 : beside ? 0.866 : 0.6, 1 - eye - 0.1028 * zoom] as [number, number], yaw: now.yaw, pitch: now.pitch, open: now.open, slip: now.slip, seed, melt: 0.24, bleed: 0.7, reach: 0 };
    front.hidden = !wide; if (wide) { one.draw({ ...pose, bleed: 0.75, only: 2, cover: 0, stop: Math.round((b.bottom - words.lastElementChild!.getBoundingClientRect().top) / c) + 1 }); cells(front, b.width, b.height); front.width = width; front.height = height; front.getContext('2d')!.drawImage(canvas, 0, 0); }  // first the lines alone, for the layer over the words: they cross the white line, and end before the Flame one
    one.draw({ ...pose, hush: [0, Math.round((b.bottom - top) / c), Math.round((right - b.left + 10) / c)] });
  };
  const tick = (t: number) => { frame = 0; const ms = Math.min(50, t - (last || t)), e = 1 - Math.exp(-ms / 130); last = t; now.yaw += (look.yaw - now.yaw) * e; now.pitch += (look.pitch - now.pitch) * e; now.open = Math.min(1, now.open + ms / 900); now.slip = Math.max(0, now.slip - ms / 280); draw(); if (now.open < 1 || now.slip || Math.abs(look.yaw - now.yaw) + Math.abs(look.pitch - now.pitch) > 0.002) wake(); else last = 0; };
  const wake = () => { if (still.matches) draw(); else frame ||= requestAnimationFrame(tick); }, slip = () => { if (still.matches) return; seed += 1.7; now.slip = 1; wake(); };
  // It arrives at once, or it takes the place of the still print when that has stood there for a while. Rows slip three times, and then only when somebody points at the picture.
  begin = () => { live(true); if (!begun) { begun = true; if (performance.now() - from > 300) now.open = 1; for (const ms of [1300, 2100, 3900]) setTimeout(slip, ms); void document.fonts.ready.then(wake); } draw(); wake(); };
  box.parentElement!.addEventListener('pointerenter', slip); addEventListener('pointermove', (e) => { if (e.pointerType === 'touch' || still.matches) return; const b = box.getBoundingClientRect(), hold = (v: number, m: number) => Math.max(-m, Math.min(m, v)); look.yaw = hold(((b.left + b.width * 0.6 - e.clientX) / innerWidth) * 1.15, 0.6); look.pitch = hold(((e.clientY - b.top - b.height * 0.32) / innerHeight) * 0.5, 0.3); wake(); }, { passive: true });
  new ResizeObserver(draw).observe(box); if (one.ready !== false) begin();
}
export {};
