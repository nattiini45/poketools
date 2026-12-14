'use client';

import { CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Play, Square } from 'lucide-react';

interface ReplayWatchTriggerProps {
  watchLabel: string;
  closeLabel: string;
  /** Shorter labels for narrow screens; the long ones show from `sm` up. */
  watchShortLabel?: string;
  closeShortLabel?: string;
  className?: string;
}

/**
 * The Watch / Close button of a replay disclosure (UI SDK `CollapsibleTrigger`). It sits inside
 * clickable rows and card headers, so its clicks and keys stop here.
 */
export default function ReplayWatchTrigger({
  watchLabel,
  closeLabel,
  watchShortLabel,
  closeShortLabel,
  className = '',
}: ReplayWatchTriggerProps) {
  return (
    <CollapsibleTrigger
      className={`inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full border border-hairline bg-surface px-3 text-body font-[600] text-accent-ink hover:bg-elevated focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-poke-focus ${className}`}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {(state) => {
        const long = state.open ? closeLabel : watchLabel;
        const short = state.open ? (closeShortLabel ?? closeLabel) : (watchShortLabel ?? watchLabel);
        return (
          <>
            {state.open ? (
              <Square aria-hidden="true" className="size-3.5 fill-current" />
            ) : (
              <Play aria-hidden="true" className="size-3.5 fill-current" />
            )}
            {short === long ? (
              <span>{long}</span>
            ) : (
              <>
                <span className="sr-only">{long}</span>
                <span aria-hidden="true" className="sm:hidden">{short}</span>
                <span aria-hidden="true" className="max-sm:hidden">{long}</span>
              </>
            )}
          </>
        );
      }}
    </CollapsibleTrigger>
  );
}
