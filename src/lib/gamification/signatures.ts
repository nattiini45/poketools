import { getAllTimePlayerAggregates, listAllTimePlayerIdsInLineUpAtLeast } from '@/lib/supabase/queries/aggregates';
import {
  getPlayerSignatures,
  listPlayerIdsWithSignatures,
  upsertPlayerSignatures,
} from '@/lib/supabase/queries/signatures';
import { listSignatureSupplementPlayers, loadSignatureSupplement } from '@/lib/pack-extensions/signature-providers';
import type { SupplementaryAppearanceRow } from '@/lib/pack-extensions/types';
import { logger, serializeError } from '@/lib/logger';
import { SIGNATURE_THRESHOLDS, type SignaturePokemon } from '@/types/signature';

/** One Pokémon's counts behind a signature slot: line-up appearances, plus the live wins, games and KOs. */
export interface SignatureCount {
  pokemon_name: string;
  appearances: number;
  wins: number;
  games: number;
  kos: number;
}

function computeWinRate(totalWins: number, totalGames: number): number {
  if (totalGames <= 0) return 0;
  return Number((totalWins / totalGames).toFixed(4));
}

/**
 * The signature slots of one set. Slot n holds the n-th Pokémon by line-up appearances when it reaches
 * `SIGNATURE_THRESHOLDS[n - 1]`; ties go to the higher win rate. A slot keeps its `unlocked_at` while the same
 * Pokémon holds it in `previous` (the stored slots of the same set).
 */
export function computeSignatureSlots(
  counts: readonly SignatureCount[],
  previous: readonly SignaturePokemon[],
  nowIso: string,
): SignaturePokemon[] {
  const eligible = counts
    .filter((count) => count.appearances >= SIGNATURE_THRESHOLDS[0])
    .sort((a, b) => {
      if (b.appearances !== a.appearances) return b.appearances - a.appearances;
      return computeWinRate(b.wins, b.games) - computeWinRate(a.wins, a.games);
    });
  const previousBySlot = new Map(previous.map((slot) => [slot.slot_number, slot]));

  const slots: SignaturePokemon[] = [];
  for (let index = 0; index < SIGNATURE_THRESHOLDS.length; index += 1) {
    const slotNumber = index + 1;
    const candidate = eligible[index];
    if (!candidate || candidate.appearances < SIGNATURE_THRESHOLDS[index]) continue;
    const previousSlot = previousBySlot.get(slotNumber);
    slots.push({
      pokemon_name: candidate.pokemon_name,
      games_played: candidate.appearances,
      win_rate: computeWinRate(candidate.wins, candidate.games),
      total_kos: candidate.kos,
      slot_number: slotNumber,
      unlocked_at: previousSlot?.pokemon_name === candidate.pokemon_name ? previousSlot.unlocked_at : nowIso,
    });
  }
  return slots;
}

/**
 * Live counts plus supplementary line-up appearances. A species only the supplement knows gets the appearances alone:
 * its win rate and KOs stay live-only (0 without live games).
 */
export function addSupplementaryAppearances(
  live: readonly SignatureCount[],
  supplement: readonly SupplementaryAppearanceRow[],
): SignatureCount[] {
  const merged = new Map(live.map((count) => [count.pokemon_name, { ...count }]));
  for (const row of supplement) {
    if (!Number.isInteger(row.appearances) || row.appearances <= 0) continue;
    const count = merged.get(row.pokemonName) ?? { pokemon_name: row.pokemonName, appearances: 0, wins: 0, games: 0, kos: 0 };
    count.appearances += row.appearances;
    merged.set(row.pokemonName, count);
  }
  return [...merged.values()];
}

/**
 * Recompute and store a player's two signature sets from the all_time line-up appearances (`total_appearances`: the
 * games the Pokémon was in the player's line-up). The supplemented set adds the active pack's supplementary
 * appearances; it is null when the pack has no provider or no appearances for the player. Returns the live set.
 */
export async function updateSignatures(playerId: string): Promise<SignaturePokemon[]> {
  const [allTimeStats, existing, supplement] = await Promise.all([
    getAllTimePlayerAggregates(playerId),
    getPlayerSignatures(playerId),
    loadSignatureSupplement(playerId),
  ]);

  const live: SignatureCount[] = allTimeStats.map((stat) => ({
    pokemon_name: stat.pokemon_name,
    appearances: stat.total_appearances,
    wins: stat.total_wins,
    games: stat.total_games,
    kos: stat.total_kos_dealt,
  }));
  const nowIso = new Date().toISOString();
  const liveSlots = computeSignatureSlots(live, existing?.signatures ?? [], nowIso);
  const supplementedSlots = supplement && supplement.length > 0
    ? computeSignatureSlots(
      addSupplementaryAppearances(live, supplement),
      existing?.supplemented_signatures ?? existing?.signatures ?? [],
      nowIso,
    )
    : null;

  const saved = await upsertPlayerSignatures(playerId, liveSlots, supplementedSlots);
  return saved.signatures;
}

/**
 * Recompute the signatures of every player whose signatures can change after the all_time player aggregates were
 * rebuilt: each player who holds a player_signatures row, each player with a Pokémon at the first threshold now, and
 * each player the active pack has supplementary line-up appearances for. Every all_time rebuild calls it
 * (`rebuildAggregatesForScope`, `rebuildMixedAggregatesForScope`): signatures are a projection of the all_time
 * counts, and a rebuild that leaves them alone shows the old slots until each player's next completed match.
 * Sequential, one player at a time; returns how many players it recomputed. A player whose recompute fails is logged
 * and skipped, and the run ends with a `SignatureRecomputeError` naming the failed players.
 */
export async function recomputeAllSignatures(): Promise<number> {
  const [holders, candidates, supplemented] = await Promise.all([
    listPlayerIdsWithSignatures(),
    listAllTimePlayerIdsInLineUpAtLeast(SIGNATURE_THRESHOLDS[0]),
    listSignatureSupplementPlayers(),
  ]);
  const playerIds = [...new Set([...holders, ...candidates, ...supplemented])];
  const failedPlayerIds: string[] = [];
  for (const playerId of playerIds) {
    try {
      await updateSignatures(playerId);
    } catch (err) {
      failedPlayerIds.push(playerId);
      logger.error('signatures', 'signature recompute failed for one player; continuing with the others', {
        code: 'signature_recompute_player_failed',
        playerId,
        error: serializeError(err),
      });
    }
  }
  if (failedPlayerIds.length > 0) {
    throw new SignatureRecomputeError(playerIds.length - failedPlayerIds.length, failedPlayerIds);
  }
  return playerIds.length;
}

/** A full recompute that visited every player but could not store some of them (each failure is logged on its own). */
export class SignatureRecomputeError extends Error {
  constructor(
    readonly recomputed: number,
    readonly failedPlayerIds: readonly string[],
  ) {
    super(`signatures of ${failedPlayerIds.length} player(s) could not be recomputed`);
    this.name = 'SignatureRecomputeError';
  }
}
