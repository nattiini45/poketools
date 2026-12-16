/**
 * Background engine types. The engine is self-contained: files in this folder import only each
 * other (no `@/` alias, no React, no DOM, no Node), so the folder can be copied as is into the
 * Showdown client (docs/backgrounds.md).
 */

export type RGB = readonly [number, number, number];

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Quad = readonly [Point, Point, Point, Point];

/** A figure plate: straight-alpha RGBA pixels of one Pokémon, trimmed to its silhouette. */
export interface Plate {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  /** Centre of the head, in plate pixels. Layouts that crop at an edge keep this point visible. */
  focus: Point;
}

export interface BackgroundFigure {
  plate: Plate;
  /** Ink of the Pokémon's first type; drives the effects, the card and the pattern tile. */
  color: RGB;
}

export const ARRANGEMENTS = ['single', 'poster', 'cards', 'peek'] as const;
/** single = one Pokémon; poster = A (team poster); cards = B (slanted cards); peek = C (edge peeks). */
export type Arrangement = (typeof ARRANGEMENTS)[number];

export const EFFECTS = ['rays', 'focus', 'rings', 'offset'] as const;
export type Effect = (typeof EFFECTS)[number];

/** C (edge peeks) is the owner's pick for the default; it was shown with rings in the look round. */
export const DEFAULT_ARRANGEMENT: Arrangement = 'peek';
export const DEFAULT_EFFECTS: readonly Effect[] = ['rings'];

export const INKS = ['light', 'dark'] as const;
export type Ink = (typeof INKS)[number];

export const MAX_FIGURES = 6;

/** Where the figures may go. All sizes in CSS pixels; the raster is `width * dpr` by `height * dpr`. */
export interface Surface {
  width: number;
  height: number;
  dpr: number;
  /** The free area the layout fills. */
  zone: Rect;
  /** Drawing is clipped to this rect (default: the whole surface). */
  clip?: Rect;
  /** Areas the host covers with its own UI; only used to measure visibility. */
  covered?: readonly Rect[];
  /** `edges`: the centre is covered (a phone home screen), so figures sit at the left and right edges. */
  fit?: 'zone' | 'edges';
}

export type Family = 'portrait' | 'landscape' | 'edges';

export interface HalftoneSpec {
  kind: 'halftone';
  figures: readonly BackgroundFigure[];
  arrangement: Arrangement;
  effects: readonly Effect[];
  ink: Ink;
  /** The colour the background sits on (page or header ground). */
  paper: RGB;
}

export interface PatternSpec {
  kind: 'pattern';
  figures: readonly BackgroundFigure[];
  ink: Ink;
  paper: RGB;
}

export type BackgroundSpec = HalftoneSpec | PatternSpec;

export type Anchor = 'foot' | 'head' | 'center';

/** One figure's place in a layout, in CSS pixels. */
export interface Placement {
  figure: number;
  anchor: Anchor;
  x: number;
  y: number;
  height: number;
  maxWidth: number;
  /** Radians, about the anchor point. */
  rotation: number;
  /** 0 = full strength; back figures fade toward the paper. */
  fade: number;
  /** Draw order: lower first. */
  layer: number;
  /** Whether the rings effect draws around this figure. */
  ring: boolean;
  /** Arrangement B: the card behind the figure. */
  card?: Quad;
}

/** A placement resolved against its plate, in device pixels. */
export interface FigureFrame {
  placement: Placement;
  plate: Plate;
  scale: number;
  /** Top-left of the unrotated plate rectangle. */
  x0: number;
  y0: number;
  w: number;
  h: number;
  pivot: Point;
  cos: number;
  sin: number;
  /** The head (plate focus) on the raster. */
  head: Point;
}
