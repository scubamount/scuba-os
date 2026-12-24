/** The types of scene.js, for the scripts of this website. */
export const MOVES: MediaQueryList;
export function chase(was: number, to: number, seconds: number, pace: number): number;
export function hold(box: HTMLElement, paint: (p: number, enter: number) => void, o?: { pace?: number; own?: number; rest?: number; still?: boolean; stops?: (number | [number, number])[] | (() => (number | [number, number])[]); need?: () => number }): () => void;
export function stay(parts: Iterable<Element>): void;
export function glow(part: HTMLElement, o?: { height?: number; most?: number }): void;
