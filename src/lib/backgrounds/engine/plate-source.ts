import type { Plate, Point } from './types';

/**
 * Where a plate comes from. `3d` plates are baked offline from the 3D figures
 * (scripts/backgrounds/bake-plates.mjs); `2d` plates are baked from Pokémon HOME renders for the
 * species without a 3D figure (scripts/backgrounds/bake-home.mjs). Both land in one manifest.
 */
export type PlateKind = '3d' | '2d';

export interface PlateEntry {
  /** Species id: the lowercase alphanumeric form of the species name (`toID`). */
  id: string;
  species: string;
  dexId: number;
  form: string;
  types: string[];
  /** Path relative to the manifest. */
  file: string;
  width: number;
  height: number;
  focus: Point;
  /** Where this plate was baked from; absent in manifests written before 2D plates existed (read as the manifest's `kind`). */
  source?: PlateKind;
}

export interface PlateManifest {
  version: 1;
  /** The primary source ('3d'); each entry's `source` says where that plate came from. */
  kind: PlateKind;
  generatedAt: string;
  plates: PlateEntry[];
}

export interface DecodedImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface PlateSource {
  readonly kind: PlateKind;
  entry(species: string): PlateEntry | null;
  load(species: string): Promise<Plate | null>;
}

export function toID(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function isPlateManifest(value: unknown): value is PlateManifest {
  if (!value || typeof value !== 'object') return false;
  const m = value as Partial<PlateManifest>;
  return m.version === 1 && (m.kind === '3d' || m.kind === '2d') && Array.isArray(m.plates);
}

/**
 * A plate source backed by a baked manifest. `decode` turns a URL into RGBA pixels and is supplied
 * by the host (a canvas in the browser, sharp in Node), which keeps this module free of DOM APIs.
 */
export function createManifestPlateSource(options: { manifest: PlateManifest; baseUrl: string; decode: (url: string) => Promise<DecodedImage> }): PlateSource {
  const byId = new Map(options.manifest.plates.map((p) => [p.id, p]));
  const cache = new Map<string, Promise<Plate | null>>();
  const base = options.baseUrl.replace(/\/+$/, '');
  return {
    kind: options.manifest.kind,
    entry: (species) => byId.get(toID(species)) ?? null,
    load(species) {
      const e = byId.get(toID(species));
      if (!e) return Promise.resolve(null);
      let p = cache.get(e.id);
      if (!p) {
        p = options.decode(`${base}/${e.file}`).then((img) => ({ width: img.width, height: img.height, data: img.data, focus: { x: (e.focus.x * img.width) / e.width, y: (e.focus.y * img.height) / e.height } }));
        p.catch(() => cache.delete(e.id));
        cache.set(e.id, p);
      }
      return p;
    },
  };
}

/** Tries each source in order (the first that has the species wins). */
export function chainPlateSources(...sources: PlateSource[]): Pick<PlateSource, 'entry' | 'load'> {
  return {
    entry: (species) => {
      for (const s of sources) {
        const e = s.entry(species);
        if (e) return e;
      }
      return null;
    },
    async load(species) {
      for (const s of sources) if (s.entry(species)) return s.load(species);
      return null;
    },
  };
}
