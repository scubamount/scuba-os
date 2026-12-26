/** The types of diver.js, for the scripts of this website. */
type Three = [number, number, number];
export interface Pose { width?: number; height?: number; at?: [number, number]; yaw?: number; pitch?: number; look?: Three; hush?: Three | [number, number]; zoom?: number; slip?: number; seed?: number; open?: number; blocks?: number; melt?: number; run?: number; tail?: number; reach?: number; fall?: number; bleed?: number; stop?: number; cover?: number; only?: 0 | 1 | 2; crew?: number; rows?: number; paper?: 0 | 1 }
export interface Diver { draw(o?: Pose): void; sign(d?: string | Array<string | undefined>): void; /** False until the program is built, and while the browser has taken the graphics away. Until then `draw` only remembers. */ readonly ready: boolean }
/** `ready` is called when all that was asked for is drawn, also after the graphics have come back, and with false when it never will be. */
export function diver(canvas: HTMLCanvasElement, ready?: (works?: boolean) => void): Diver | null;
/** Sizes a canvas for a place of W by H pixels. A cell is a whole number of screen pixels. */
export function cells(canvas: HTMLCanvasElement, W: number, H: number): { cell: number; width: number; height: number };
