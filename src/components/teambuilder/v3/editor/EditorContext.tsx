'use client';

import { createContext, useContext } from 'react';
import type { EditorState, EditorAction } from './state';
import type { FormatSpeciesListItem } from '@/lib/pkmn/species-list';
import type { LegalityUniverse } from '@/lib/pkmn/dex';

interface EditorContextValue {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  universe?: LegalityUniverse;
  kitSpecies?: FormatSpeciesListItem[] | null;
}

export const EditorContext = createContext<EditorContextValue | null>(null);

export function useEditorContext(): EditorContextValue {
  const ctx = useContext(EditorContext);
  if (!ctx) throw new Error('useEditorContext must be used within TeamsEditor');
  return ctx;
}
