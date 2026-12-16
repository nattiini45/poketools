'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { cn } from '@/lib/utils/cn';
import { backgroundPlatesUrl, backgroundSpec, drawsFigures, loadFigures, paintBackground, parseCssRgb, plateSource } from '@/lib/backgrounds/canvas';
import type { ResolvedBackground } from '@/lib/backgrounds/preference';
import type { RGB } from '@/lib/backgrounds/engine';

const CREAM: RGB = [232, 217, 181];
const MAX_DPR = 2;

interface BackgroundArtProps {
  background: ResolvedBackground;
  /** Sizes and places the art; the element also carries the ground colour the art is printed on. */
  className?: string;
}

/**
 * A player's halftone or signature-pattern background, composed in the browser for the element's size and the
 * viewer's theme (docs/backgrounds.md, "PokéTools surfaces"). Decorative: hidden from assistive tech. Draws nothing
 * while the plates load, when this deployment has none, or when no chosen Pokémon has a plate.
 */
export default function BackgroundArt({ background, className }: BackgroundArtProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();
  const ink = resolvedTheme === 'dark' ? 'dark' : 'light';
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [ready, setReady] = useState(false);
  const key = drawsFigures(background)
    ? [background.kind, background.species.join(','), background.kind === 'halftone' ? `${background.arrangement}:${background.effects.join(',')}` : ''].join('|')
    : '';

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
    if (!host || !canvas || !size || size.width < 8 || size.height < 8 || !base || !drawsFigures(background)) {
      setReady(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      const source = await plateSource(base);
      if (!source || cancelled) return;
      const figures = await loadFigures(source, background.species);
      if (cancelled) return;
      const paper = parseCssRgb(getComputedStyle(host).backgroundColor) ?? CREAM;
      const spec = backgroundSpec(background, figures, ink, paper);
      if (!spec) {
        setReady(false);
        return;
      }
      const dpr = Math.min(MAX_DPR, Math.max(1, window.devicePixelRatio || 1));
      paintBackground(canvas, spec, { width: size.width, height: size.height, dpr, zone: { x: 0, y: 0, w: size.width, h: size.height } });
      setReady(true);
    })();
    return () => {
      cancelled = true;
    };
    // `key` stands for the background's drawn fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ink, size]);

  return (
    <div ref={hostRef} aria-hidden="true" data-slot="background-art" className={cn('pointer-events-none relative overflow-hidden bg-sunken', className)}>
      <canvas
        ref={canvasRef}
        data-ready={ready ? '' : undefined}
        className="absolute inset-0 block h-full w-full opacity-0 data-[ready]:opacity-100 motion-safe:transition-opacity motion-safe:duration-300"
      />
    </div>
  );
}
