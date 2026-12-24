/** The types of drip.js, for the scripts of this website. */
type Pair = [number, number];
export interface Lines { width?: number; height?: number; at?: Pair; size?: Pair; hush?: Pair; live?: boolean; melt?: number; run?: number; drop?: number; rest?: number; reach?: number; fall?: number; bleed?: number; cover?: number; stop?: number; only?: 0 | 1 | 2; open?: number; slip?: number; seed?: number; tone?: 0 | 1; heat?: number }
export interface Drip { draw(to: HTMLCanvasElement, picture: HTMLCanvasElement | HTMLImageElement, o?: Lines): void }
export function drip(): Drip | null;
/** The letters of an element as a picture with one pixel for each cell of `base`. */
export function letters(el: Element, base: Element, cell: number, o?: { foot?: number; colour?: string }): HTMLCanvasElement;
