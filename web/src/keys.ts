/** Key tables: DOM `KeyboardEvent.code` and US-layout characters to Linux evdev codes. */
import { SandboxError } from './errors.ts';
const row = (names: string, first: number): Array<[string, number]> => names.split(' ').map((n, i) => [n, first + i]);
export const CODE: ReadonlyMap<string, number> = new Map([
  ...row('Escape Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Backspace Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter ControlLeft KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote Backquote ShiftLeft Backslash KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash ShiftRight NumpadMultiply AltLeft Space CapsLock F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 NumLock ScrollLock Numpad7 Numpad8 Numpad9 NumpadSubtract Numpad4 Numpad5 Numpad6 NumpadAdd Numpad1 Numpad2 Numpad3 Numpad0 NumpadDecimal', 1),
  ['IntlBackslash', 86], ['F11', 87], ['F12', 88], ['NumpadEnter', 96], ['ControlRight', 97], ['NumpadDivide', 98], ['PrintScreen', 99], ['AltRight', 100],
  ['Home', 102], ['ArrowUp', 103], ['PageUp', 104], ['ArrowLeft', 105], ['ArrowRight', 106], ['End', 107], ['ArrowDown', 108], ['PageDown', 109], ['Insert', 110], ['Delete', 111], ['Pause', 119], ['MetaLeft', 125], ['MetaRight', 126], ['ContextMenu', 127],
]);
const ALIAS: Record<string, string> = { ctrl: 'ControlLeft', control: 'ControlLeft', shift: 'ShiftLeft', alt: 'AltLeft', option: 'AltLeft', meta: 'MetaLeft', super: 'MetaLeft', cmd: 'MetaLeft', win: 'MetaLeft', return: 'Enter', enter: 'Enter', esc: 'Escape', del: 'Delete', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', pgup: 'PageUp', pgdn: 'PageDown', space: 'Space', backspace: 'Backspace', tab: 'Tab' };
const PLAIN = "`1234567890-=\tqwertyuiop[]\n\\asdfghjkl;'zxcvbnm,./ ", SHIFTED = '~!@#$%^&*()_+\0QWERTYUIOP{}\0|ASDFGHJKL:"ZXCVBNM<>?\0';
const ORDER = 'Backquote Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal Tab KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight Enter Backslash KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash Space'.split(' ');
/** Evdev code and shift state for one character. */
export function charKey(ch: string): { code: number; shift: boolean } {
  let i = PLAIN.indexOf(ch); if (i >= 0) return { code: CODE.get(ORDER[i]!)!, shift: false };
  i = ch === '\0' ? -1 : SHIFTED.indexOf(ch); if (i >= 0) return { code: CODE.get(ORDER[i]!)!, shift: true };
  throw new SandboxError('unsupported', `no key for ${JSON.stringify(ch)} on a US keyboard: use writeFile or the clipboard`);
}
/** Parse `ctrl+shift+t`, `Enter`, `F5` or `a` into evdev codes, modifiers first. */
export function chord(s: string): number[] {
  return (s === '+' ? ['+'] : s.split('+')).flatMap((part) => {
    const name = ALIAS[part.toLowerCase()] ?? (CODE.has(part) ? part : [...CODE.keys()].find((k) => k.toLowerCase() === part.toLowerCase())); if (name) return [CODE.get(name)!];
    if ([...part].length === 1) { const k = charKey(part); return k.shift ? [CODE.get('ShiftLeft')!, k.code] : [k.code]; }
    throw new SandboxError('invalid', `unknown key: ${part}`);
  });
}
