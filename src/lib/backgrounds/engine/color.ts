import type { RGB } from './types';

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export function scale(a: RGB, k: number): RGB {
  return [a[0] * k, a[1] * k, a[2] * k];
}

/** Relative luminance on 0..1 (Rec. 601 weights; good enough for dot sizing). */
export function luminance(c: RGB): number {
  return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
}

export function complement(c: RGB): RGB {
  const max = Math.max(c[0], c[1], c[2]);
  const min = Math.min(c[0], c[1], c[2]);
  return [max + min - c[0], max + min - c[1], max + min - c[2]];
}

export const BLACK: RGB = [0, 0, 0];
export const WHITE: RGB = [255, 255, 255];
/** Warm near-black ink, the dot colour of the light ink. */
export const INK_DARK: RGB = [30, 20, 10];
