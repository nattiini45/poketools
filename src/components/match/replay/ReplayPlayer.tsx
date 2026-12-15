'use client';

import { useEffect, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { useT } from '@/i18n/client';
import { matchMessages } from '@/i18n/messages/match';
import {
  readReplayEmbedMessage,
  replayEmbedUrl,
  type ReplayEmbedErrorReason,
  type ReplayEmbedSource,
  type ReplayEmbedTheme,
} from '@/lib/showdown/replay-embed';

/** Without a word from the viewer by then, the player gives way to the fallback. */
export const REPLAY_PLAYER_TIMEOUT_MS = 30_000;

type FallbackReason = ReplayEmbedErrorReason | 'private';

interface ReplayPlayerProps {
  source: ReplayEmbedSource;
  showdownOrigin: string;
  /** Accessible name of the frame. */
  title: string;
  /** The ↗ link of the fallback: the replay on Showdown or our viewer page. */
  linkHref: string | null;
}

/**
 * The replay viewer of our Showdown host in embed mode. Mounted only when its disclosure opens, so
 * a page whose replays nobody opens loads nothing. It starts paused at turn 0 with no result shown.
 * Messages count only from the Showdown origin and this frame's window.
 */
export default function ReplayPlayer({ source, showdownOrigin, title, linkHref }: ReplayPlayerProps) {
  const t = useT(matchMessages);
  const { resolvedTheme } = useTheme();
  const [theme] = useState<ReplayEmbedTheme>(() => (resolvedTheme === 'dark' ? 'dark' : 'light'));
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [fallback, setFallback] = useState<FallbackReason | null>(source.kind === 'private' ? 'private' : null);

  useEffect(() => {
    if (source.kind === 'private') return;
    let heard = false;
    function onMessage(event: MessageEvent) {
      if (event.origin !== showdownOrigin || event.source !== frameRef.current?.contentWindow) return;
      const message = readReplayEmbedMessage(event.data);
      if (!message) return;
      heard = true;
      if (message.type === 'height') setHeight(message.height);
      else setFallback(message.reason);
    }
    window.addEventListener('message', onMessage);
    const timer = window.setTimeout(() => {
      if (!heard) setFallback('unavailable');
    }, REPLAY_PLAYER_TIMEOUT_MS);
    return () => {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    };
  }, [source.kind, showdownOrigin]);

  if (fallback || source.kind === 'private') {
    const reason = fallback ?? 'private';
    const text =
      reason === 'private' ? t('replayPlayer.private') : reason === 'not_found' ? t('replayPlayer.notFound') : t('replayPlayer.unavailable');
    return (
      <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-poke-md border border-hairline bg-elevated px-4 py-3 text-body text-fg-muted">
        <span>{text}</span>
        {linkHref && (
          <a
            href={linkHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-6 items-center rounded-[3px] font-[550] text-accent-ink hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poke-focus"
          >
            {t('replayPlayer.openOnShowdown')}
          </a>
        )}
      </div>
    );
  }

  return (
    <div>
      <iframe
        ref={frameRef}
        src={replayEmbedUrl(source, theme, showdownOrigin)}
        title={title}
        sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        allow="autoplay"
        className={`block w-full rounded-poke-sm border-0 ${height === null ? 'h-[560px] sm:h-[460px]' : ''}`}
        style={height === null ? undefined : { height }}
      />
      <p className="mt-1.5 text-caption text-fg-muted">{t('replayPlayer.spoilerNote')}</p>
    </div>
  );
}
