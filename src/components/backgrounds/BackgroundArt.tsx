'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { cn } from '@/lib/utils/cn';
import { backgroundPlatesUrl, backgroundSpec, drawsFigures, loadFigures, paintBackground, parseCssRgb, plateSource } from '@/lib/backgrounds/canvas';
import type { ResolvedBackground } from '@/lib/backgrounds/preference';
import { EFFECTS, type RGB } from '@/lib/backgrounds/engine';

const CREAM: RGB = [232, 217, 181];
const MAX_DPR = 2;

interface BackgroundArtProps {
  background: ResolvedBackground;
  /** Sizes and places the art; the element also carries the ground colour the art is printed on. */
  className?: string;
  /**
   * Compose for this size (CSS pixels) instead of the element's, and scale the result into the element, which takes
   * its aspect ratio: the settings preview shows a surface at its real proportions.
   */
  composeSize?: { width: number; height: number };
  /**
   * Elements of the surrounding card that carry text (matched inside the element's parent). The layout keeps every
   * Pokémon's head off them where it can, so figures stay recognisable under the card's UI. A scaled preview's
   * elements are measured in its own pixels and scaled to `composeSize`.
   */
  coverSelector?: string;
}

/**
 * A player's halftone or signature-pattern background, composed in the browser for the element's size and the
 * viewer's theme (docs/backgrounds.md, "PokéTools surfaces"). Decorative: hidden from assistive tech. Draws nothing
 * while the plates load, when this deployment has none, or when no chosen Pokémon has a plate.
 */
export default function BackgroundArt({ background, className, composeSize, coverSelector }: BackgroundArtProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();
  const ink = resolvedTheme === 'dark' ? 'dark' : 'light';
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  // The drawn fields as primitives, so the effect re-runs on a real change, not on a new object with the same values.
  const drawn = drawsFigures(background) ? background : null;
  const kind = drawn?.kind ?? null;
  const speciesKey = drawn ? drawn.species.join(',') : '';
  const arrangement = drawn?.kind === 'halftone' ? drawn.arrangement : null;
  const effectsKey = drawn?.kind === 'halftone' ? drawn.effects.join(',') : '';
  const composeWidth = composeSize?.width ?? null;
  const composeHeight = composeSize?.height ?? null;
  const drawKey = [kind, speciesKey, arrangement, effectsKey, ink, size?.width, size?.height, composeWidth, composeHeight].join('|');
  // The key of the last composition that drew; the canvas shows only while it matches what is asked for now.
  const [drewKey, setDrewKey] = useState<string | null>(null);
  const ready = drewKey === drawKey;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      setSize((prev) => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    const base = backgroundPlatesUrl();
    if (!host || !canvas || !size || size.width < 8 || size.height < 8 || !base || !kind || !speciesKey) return;
    const species = speciesKey.split(',');
    const target: ResolvedBackground =
      kind === 'halftone' && arrangement
        ? { kind, isDefault: false, species, arrangement, effects: EFFECTS.filter((e) => effectsKey.split(',').includes(e)) }
        : { kind: 'pattern', isDefault: false, species };
    let cancelled = false;
    void (async () => {
      const source = await plateSource(base);
      if (!source || cancelled) return;
      const figures = await loadFigures(source, target.species);
      if (cancelled) return;
      const paper = parseCssRgb(getComputedStyle(host).backgroundColor) ?? CREAM;
      const spec = backgroundSpec(target, figures, ink, paper);
      if (!spec) return;
      const width = composeWidth ?? size.width;
      const height = composeHeight ?? size.height;
      const origin = host.getBoundingClientRect();
      const scale = width / size.width;
      const covered = coverSelector && host.parentElement
        ? [...host.parentElement.querySelectorAll(coverSelector)].map((el) => {
            const r = el.getBoundingClientRect();
            return { x: (r.left - origin.left) * scale, y: (r.top - origin.top) * scale, w: r.width * scale, h: r.height * scale };
          })
        : [];
      // A scaled preview never shows more pixels than its element holds, so it composes at 1×.
      const dpr = composeWidth === null ? Math.min(MAX_DPR, Math.max(1, window.devicePixelRatio || 1)) : 1;
      paintBackground(canvas, spec, { width, height, dpr, zone: { x: 0, y: 0, w: width, h: height }, covered });
      setDrewKey(drawKey);
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, speciesKey, arrangement, effectsKey, ink, size, composeWidth, composeHeight, coverSelector, drawKey]);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      data-slot="background-art"
      className={cn('pointer-events-none relative overflow-hidden bg-sunken', className)}
      style={composeSize ? { aspectRatio: `${composeSize.width} / ${composeSize.height}` } : undefined}
    >
      <canvas
        ref={canvasRef}
        data-ready={ready ? '' : undefined}
        className="absolute inset-0 block h-full w-full opacity-0 data-[ready]:opacity-100 motion-safe:transition-opacity motion-safe:duration-300"
      />
    </div>
  );
}
