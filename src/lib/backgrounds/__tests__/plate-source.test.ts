import { describe, expect, it, vi } from 'vitest';
import { chainPlateSources, createManifestPlateSource, isPlateManifest, toID, type DecodedImage, type PlateManifest } from '../engine';

const manifest: PlateManifest = {
  version: 1,
  kind: '3d',
  generatedAt: '2026-12-16T00:00:00.000Z',
  plates: [
    { id: 'jangmoo', species: 'Jangmo-o', dexId: 782, form: 'regular', types: ['Dragon'], file: 'regular/782.0123456789ab.webp', width: 400, height: 500, focus: { x: 200, y: 120 } },
    { id: 'geodudealola', species: 'Geodude-Alola', dexId: 74, form: 'alolan', types: ['Rock', 'Electric'], file: 'alolan/74.ba9876543210.webp', width: 512, height: 200, focus: { x: 256, y: 90 } },
  ],
};

function image(width: number, height: number): DecodedImage {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

describe('toID', () => {
  it('matches the species ids of @pkmn', () => {
    expect(toID('Jangmo-o')).toBe('jangmoo');
    expect(toID('Geodude-Alola')).toBe('geodudealola');
    expect(toID('Flabébé')).toBe('flabb');
  });
});

describe('isPlateManifest', () => {
  it('accepts a v1 manifest and rejects anything else', () => {
    expect(isPlateManifest(manifest)).toBe(true);
    expect(isPlateManifest({ ...manifest, version: 2 })).toBe(false);
    expect(isPlateManifest({ ...manifest, kind: 'photo' })).toBe(false);
    expect(isPlateManifest({ ...manifest, plates: null })).toBe(false);
    expect(isPlateManifest(null)).toBe(false);
  });
});

describe('createManifestPlateSource', () => {
  it('resolves species by name, loads from the base URL and scales the focus to the decoded size', async () => {
    const decode = vi.fn(async () => image(200, 250));
    const source = createManifestPlateSource({ manifest, baseUrl: 'https://assets.example/backgrounds/', decode });
    expect(source.kind).toBe('3d');
    expect(source.entry('Jangmo-o')?.dexId).toBe(782);
    const plate = await source.load('jangmo-o');
    expect(decode).toHaveBeenCalledWith('https://assets.example/backgrounds/regular/782.0123456789ab.webp');
    expect(plate).toMatchObject({ width: 200, height: 250, focus: { x: 100, y: 60 } });
  });

  it('decodes each plate once', async () => {
    const decode = vi.fn(async () => image(10, 10));
    const source = createManifestPlateSource({ manifest, baseUrl: '/b', decode });
    await Promise.all([source.load('Jangmo-o'), source.load('jangmoo')]);
    expect(decode).toHaveBeenCalledTimes(1);
  });

  it('retries a plate whose decode failed', async () => {
    const decode = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValue(image(10, 10));
    const source = createManifestPlateSource({ manifest, baseUrl: '/b', decode });
    await expect(source.load('Jangmo-o')).rejects.toThrow('network');
    await expect(source.load('Jangmo-o')).resolves.toMatchObject({ width: 10 });
    expect(decode).toHaveBeenCalledTimes(2);
  });

  it('serves the 2D plates of a mixed manifest like the 3D ones', async () => {
    const mixed: PlateManifest = {
      ...manifest,
      plates: [
        { ...manifest.plates[0], source: '3d' },
        { id: 'pikachu', species: 'Pikachu', dexId: 25, form: 'regular', types: ['Electric'], file: '2d/pikachu.0123456789ab.webp', width: 196, height: 200, focus: { x: 60, y: 70 }, source: '2d' },
      ],
    };
    expect(isPlateManifest(mixed)).toBe(true);
    const decode = vi.fn(async () => image(392, 400));
    const source = createManifestPlateSource({ manifest: mixed, baseUrl: 'https://plates.example/v1', decode });
    expect(source.entry('Pikachu')?.source).toBe('2d');
    expect(source.entry('Jangmo-o')?.source).toBe('3d');
    const plate = await source.load('pikachu');
    expect(decode).toHaveBeenCalledWith('https://plates.example/v1/2d/pikachu.0123456789ab.webp');
    expect(plate?.focus).toEqual({ x: 120, y: 140 });
  });

  it('returns null for a species without a plate', async () => {
    const source = createManifestPlateSource({ manifest, baseUrl: '/b', decode: async () => image(1, 1) });
    expect(source.entry('Pikachu')).toBeNull();
    await expect(source.load('Pikachu')).resolves.toBeNull();
  });
});

describe('chainPlateSources', () => {
  it('takes the first source that has the species', async () => {
    const threeD = createManifestPlateSource({ manifest, baseUrl: '/3d', decode: async () => image(3, 3) });
    const twoD = createManifestPlateSource({
      manifest: { ...manifest, kind: '2d', plates: [{ ...manifest.plates[0], id: 'pikachu', species: 'Pikachu', dexId: 25 }] },
      baseUrl: '/2d',
      decode: async () => image(2, 2),
    });
    const chain = chainPlateSources(threeD, twoD);
    expect((await chain.load('Jangmo-o'))?.width).toBe(3);
    expect((await chain.load('Pikachu'))?.width).toBe(2);
    expect(chain.entry('Pikachu')?.dexId).toBe(25);
    expect(chain.entry('Mew')).toBeNull();
    await expect(chain.load('Mew')).resolves.toBeNull();
  });
});
