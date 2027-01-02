export const glsl: string;
export const studio: string;
export const wgsl: string;
export function make(size: number): {
  cv: HTMLCanvasElement;
  ok: boolean;
  draw: (turn: number[], dark: boolean) => void;
};
export function roll(turn: number[], az: number, ax: number): number[];
export function svg(r: number, x?: number, y?: number): string;
