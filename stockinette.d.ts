export interface Grid {
  cols: number;
  rows: number;
  /** Hex colours, one per ball of yarn. */
  palette: string[];
  /** One palette index per stitch, row by row from the top left. */
  cells: Uint8Array;
}

/** Height of a stitch divided by its width. */
export const RATIO: number;

export function toGrid(
  image: { data: ArrayLike<number>; width: number; height: number },
  options: { cols: number; rows: number; colors?: number; ground?: string },
): Grid;

/** Returns null when the text needs letters outside the built-in alphabet. */
export function textGrid(
  text: string,
  options?: { palette?: string[]; most?: number; bands?: boolean },
): Grid | null;

export function stitchAt(k: number, cols: number): [row: number, col: number];
export function isUndone(row: number, col: number, undone: number, cols: number): boolean;
export function measure(grid: Grid): { counts: number[]; width: number; height: number; float: number };
export function chart(grid: Grid, options?: { title?: string }): string;
export function render(grid: Grid, cell?: number): HTMLCanvasElement;

export interface FilmOptions {
  width?: number;
  height?: number;
  seconds?: number;
  background?: string;
  under?: string;
  margin?: number;
}
export function film(grid: Grid, options?: FilmOptions): {
  canvas: HTMLCanvasElement;
  piece: Knit;
  step(dt: number): boolean;
};
export function clip(grid: Grid, options?: FilmOptions & { onprogress?(progress: number): void }): Promise<Blob>;

export class Knit {
  constructor(grid: Grid, options?: {
    cell?: number; x?: number; y?: number; floor?: number; left?: number; right?: number; scale?: number;
  });
  readonly progress: number;
  readonly attached: boolean;
  readonly asleep: boolean;
  grab(x: number, y: number, node?: number): void;
  move(x: number, y: number): void;
  letGo(): void;
  pull(seconds?: number): void;
  reknit(): void;
  step(dt: number): void;
  drawFabric(ctx: CanvasRenderingContext2D, all?: boolean): void;
  drawYarn(ctx: CanvasRenderingContext2D): void;
}

export class KnitImg extends HTMLElement {
  grid: Grid | null;
  readonly progress: number;
  /** True once the last stitch is off. */
  readonly open: boolean;
  cast(grid: Grid): void;
  pull(seconds?: number): Promise<void>;
  knit(): Promise<void>;
  toggle(): void;
  chart(title?: string): string;
  png(cell?: number): Promise<Blob>;
}

/** Replace an <img> on the page with its knitted version. */
export default function stockinette(
  target: HTMLImageElement | string,
  options?: Record<string, string | number>,
): KnitImg;

declare global {
  interface HTMLElementTagNameMap {
    'knit-img': KnitImg;
  }
}
