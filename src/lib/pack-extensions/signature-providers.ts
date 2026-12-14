import 'server-only';
import raw from '@pack-signature-providers';
import type { PackSignatureProviders, SupplementaryAppearanceRow } from './types';

/**
 * The active pack's signature providers (docs/format-packs.md, "Pack extensions"), read through the lightweight
 * `@pack-signature-providers` entry (`extensions/signature-providers.ts`). This is the ONLY module that imports it. It
 * is separate from `@/lib/pack-extensions` because the signature writes run inside match finalize and the aggregate
 * rebuilds: those must not pull the full extension barrel and its React server components into their import graph.
 * The example pack exports `{}`, so a public checkout runs nothing here.
 */
const providers: PackSignatureProviders = raw;

/**
 * A player's supplementary line-up appearances for the stored supplemented signature set; null when the active pack
 * has no provider (nothing runs). Not viewer-scoped. Errors propagate: the signature write fails as a whole and its
 * caller reports it, so a stored set is never built from a partial read.
 */
export async function loadSignatureSupplement(playerId: string): Promise<readonly SupplementaryAppearanceRow[] | null> {
  const provider = providers.supplementarySignatureAppearances;
  if (!provider) return null;
  return provider(playerId);
}

/** Players the active pack has supplementary line-up appearances for; [] without a provider. Errors propagate. */
export async function listSignatureSupplementPlayers(): Promise<readonly string[]> {
  const provider = providers.supplementarySignaturePlayers;
  if (!provider) return [];
  return provider();
}
