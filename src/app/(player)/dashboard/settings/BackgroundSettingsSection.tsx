import { getSessionPlayer } from '@/lib/auth/helpers';
import { backgroundPlatesUrl } from '@/lib/backgrounds/canvas';
import { loadSignatureSpecies } from '@/lib/backgrounds/load.server';
import { backgroundSpeciesNames } from '@/lib/backgrounds/species';
import type { BackgroundPreference } from '@/lib/backgrounds/preference';
import { logger } from '@/lib/logger';
import { getPlayerBackground } from '@/lib/supabase/queries/player-backgrounds';
import BackgroundSettingsForm from './BackgroundSettingsForm';

/**
 * Settings card for the player's background (docs/backgrounds.md). Server component: the page is authenticated, so
 * the stored row and the signature species are read here (display reads; the write goes through the live guard of
 * `PUT /api/players/me/background`). A failed read is logged and disclosed in the card; the form then starts from
 * the default.
 *
 * Hidden where no plates are served: no PokéTools surface would draw the choice, and the Showdown client does not
 * read it yet, so a player could save something that shows nowhere.
 */
export default async function BackgroundSettingsSection() {
  if (!backgroundPlatesUrl()) return null;
  const sessionPlayer = await getSessionPlayer();
  if (!sessionPlayer) return null;
  let stored: BackgroundPreference | null = null;
  let signatureSpecies: string[] = [];
  let readFailed = false;
  try {
    [stored, signatureSpecies] = await Promise.all([getPlayerBackground(sessionPlayer.playerId), loadSignatureSpecies(sessionPlayer.playerId)]);
  } catch (err) {
    readFailed = true;
    logger.error('settings/background', 'background read failed', { playerId: sessionPlayer.playerId, error: err instanceof Error ? err.message : String(err) });
  }
  const speciesNames = backgroundSpeciesNames([...signatureSpecies, ...(stored?.species ?? [])]);
  return <BackgroundSettingsForm stored={stored} readFailed={readFailed} signatureSpecies={signatureSpecies} speciesNames={speciesNames} />;
}
