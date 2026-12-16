import 'server-only';

import { selectSignatureSet } from '@/lib/gamification/signature-sets';
import { signaturesIncludeSupplement } from '@/lib/pack-extensions';
import { getPlayerBackground } from '@/lib/supabase/queries/player-backgrounds';
import { getPlayerSignatures } from '@/lib/supabase/queries/signatures';
import { resolveBackground, type BackgroundPreference, type ResolvedBackground } from './preference';
import { signatureSpeciesIds } from './species';

export interface PlayerBackgroundView {
  /** The stored preference; null means the player never chose one and the default applies. */
  stored: BackgroundPreference | null;
  resolved: ResolvedBackground;
  /** The player's signature species as ids in slot order (what "My signatures" draws). */
  signatures: string[];
}

/** The signature species a viewer sees for the player (the same set the profile shows), as ids in slot order. */
export async function loadSignatureSpecies(playerId: string): Promise<string[]> {
  const [signatures, withSupplement] = await Promise.all([getPlayerSignatures(playerId), signaturesIncludeSupplement()]);
  return signatures ? signatureSpeciesIds(selectSignatureSet(signatures, withSupplement).signatures) : [];
}

/** A player's stored background and what it resolves to. Two narrow reads (preference, signatures). */
export async function loadPlayerBackground(playerId: string): Promise<PlayerBackgroundView> {
  const [stored, signatures] = await Promise.all([getPlayerBackground(playerId), loadSignatureSpecies(playerId)]);
  return { stored, resolved: resolveBackground(stored, signatures), signatures };
}
