import { typeColors } from '@/lib/design/tokens';
import {
  composeBackground,
  createManifestPlateSource,
  isPlateManifest,
  MAX_FIGURES,
  type BackgroundFigure,
  type BackgroundSpec,
  type DecodedImage,
  type Ink,
  type PlateSource,
  type RGB,
  type Surface,
} from './engine';
import type { ResolvedBackground } from './preference';

/**
 * The browser host of the engine (docs/backgrounds.md, "PokéTools surfaces"): where plates come from, how they are
 * decoded, and how a resolved background becomes pixels on a canvas. Client-only at call time (fetch, canvas).
 */

const MANIFEST = 'plates.v1.json';
const FALLBACK_INK: RGB = [150, 150, 150];

/**
 * Base URL of the baked plates, or null when this deployment has none: then no surface draws a background and the
 * profile header keeps its plain layout. Root-relative (the local mirror, set by `.claude/local-assets.cjs` once a
 * bake exists) or https: production points it at the published plates (scripts/backgrounds/publish-plates.mjs).
 */
export function backgroundPlatesUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_BACKGROUND_PLATES_URL?.trim();
  if (!raw) return null;
  const base = raw.replace(/\/+$/, '');
  if (base.startsWith('/') && !base.startsWith('//')) return base;
  if (/^https:\/\/[^\s/]+(\/\S*)?$/.test(base)) return base;
  return null;
}

/** Whether a resolved background draws figures on a PokéTools surface. Showdown's own art is the client's alone. */
export function drawsFigures(background: ResolvedBackground | null): background is Extract<ResolvedBackground, { kind: 'halftone' | 'pattern' }> {
  return background !== null && (background.kind === 'halftone' || background.kind === 'pattern') && background.species.length > 0;
}

function hslToRgb(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/** The ink of a Pokémon: its first type's colour (the site's type tokens). */
export function typeInk(types: readonly string[]): RGB {
  const m = /hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)/.exec(typeColors[types[0] ?? '']?.bg ?? '');
  return m ? hslToRgb(Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100) : FALLBACK_INK;
}

/** Parses a computed `rgb()`/`rgba()` colour; null for anything else. */
export function parseCssRgb(value: string): RGB | null {
  const m = /^rgba?\(\s*(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)[,\s]+(\d+(?:\.\d+)?)/.exec(value.trim());
  return m ? [Math.round(Number(m[1])), Math.round(Number(m[2])), Math.round(Number(m[3]))] : null;
}

async function decodeImage(url: string): Promise<DecodedImage> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`plate ${url} answered ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none' });
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(bitmap, 0, 0);
    const { data, width, height } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { data, width, height };
  } finally {
    bitmap.close();
  }
}

const sources = new Map<string, Promise<PlateSource | null>>();

/** The plate source for a base URL, loaded once per page. A missing or malformed manifest is null (nothing draws). */
export function plateSource(base: string): Promise<PlateSource | null> {
  let source = sources.get(base);
  if (!source) {
    source = fetch(`${base}/${MANIFEST}`)
      .then(async (res) => {
        if (!res.ok) return null;
        const manifest: unknown = await res.json();
        return isPlateManifest(manifest) ? createManifestPlateSource({ manifest, baseUrl: base, decode: decodeImage }) : null;
      })
      .catch(() => null);
    sources.set(base, source);
  }
  return source;
}

/** The figures of the species that have a plate, in order; a species without one (or a failed decode) is skipped. */
export async function loadFigures(source: PlateSource, species: readonly string[]): Promise<BackgroundFigure[]> {
  const figures = await Promise.all(
    species.slice(0, MAX_FIGURES).map(async (id): Promise<BackgroundFigure | null> => {
      const entry = source.entry(id);
      if (!entry) return null;
      const plate = await source.load(id).catch(() => null);
      return plate ? { plate, color: typeInk(entry.types) } : null;
    }),
  );
  return figures.filter((f): f is BackgroundFigure => f !== null);
}

/** The engine spec for a resolved background, or null when there is nothing to draw. */
export function backgroundSpec(background: ResolvedBackground, figures: readonly BackgroundFigure[], ink: Ink, paper: RGB): BackgroundSpec | null {
  if (figures.length === 0) return null;
  if (background.kind === 'halftone') return { kind: 'halftone', figures, arrangement: background.arrangement, effects: background.effects, ink, paper };
  if (background.kind === 'pattern') return { kind: 'pattern', figures, ink, paper };
  return null;
}

/** Composes `spec` on `surface` and puts the pixels on the canvas (backing store `width × dpr` by `height × dpr`). */
export function paintBackground(canvas: HTMLCanvasElement, spec: BackgroundSpec, surface: Surface): void {
  const { raster } = composeBackground(spec, surface);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.width = raster.width;
  canvas.height = raster.height;
  ctx.putImageData(new ImageData(raster.data as Uint8ClampedArray<ArrayBuffer>, raster.width, raster.height), 0, 0);
}
