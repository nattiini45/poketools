'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

interface ReplayGroupValue {
  openKey: string | null;
  setOpenKey: (key: string | null) => void;
}

const ReplayGroupContext = createContext<ReplayGroupValue | null>(null);

/** One replay player open at a time among the disclosures inside. */
export function ReplayGroup({ children }: { children: ReactNode }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const value = useMemo(() => ({ openKey, setOpenKey }), [openKey]);
  return <ReplayGroupContext.Provider value={value}>{children}</ReplayGroupContext.Provider>;
}

/** Open state of one replay disclosure: shared with its `ReplayGroup`, or its own outside one. */
export function useReplayDisclosure(key: string) {
  const group = useContext(ReplayGroupContext);
  const [ownOpen, setOwnOpen] = useState(false);
  const open = group ? group.openKey === key : ownOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (!group) {
        setOwnOpen(next);
        return;
      }
      if (next) group.setOpenKey(key);
      else if (group.openKey === key) group.setOpenKey(null);
    },
    [group, key],
  );
  return { open, setOpen };
}

/**
 * Scroll margin of a replay disclosure's scroll target: the sticky site nav (64 px and its hairline)
 * plus a little air, so a revealed card lands just below the nav.
 */
export const REPLAY_REVEAL_CLASS = 'scroll-mt-20';

/**
 * Keeps an opened replay in view. Opening a player closes the one above it, and the page above
 * shrinks by that player's height, which can carry the card that was just opened up under the sticky
 * nav or off the screen. Once the layout settles, a target whose top sits above its scroll margin is
 * scrolled back so it starts just below the nav; a target already in view is left alone.
 */
export function useRevealWhenOpened<T extends HTMLElement>(open: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const target = ref.current;
        if (!target) return;
        const margin = Number.parseFloat(getComputedStyle(target).scrollMarginTop) || 0;
        if (target.getBoundingClientRect().top >= margin) return;
        const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
        target.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
  return ref;
}
