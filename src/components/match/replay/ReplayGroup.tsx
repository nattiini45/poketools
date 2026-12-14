'use client';

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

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
