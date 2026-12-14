import { supabase } from '../client';
import { readBoundedPages } from '../read-bounded-pages';
import type { Tables, TablesInsert } from '@/types/database';
import type { PlayerSignatures, SignaturePokemon, SignatureSets } from '@/types/signature';

type PlayerSignaturesRow = Tables<'player_signatures'>;

function toSignatureList(raw: unknown): SignaturePokemon[] {
  return Array.isArray(raw) ? (raw as SignaturePokemon[]) : [];
}

function toSignatureSets(row: Pick<PlayerSignaturesRow, 'signatures' | 'supplemented_signatures'>): SignatureSets {
  return {
    signatures: toSignatureList(row.signatures),
    supplemented_signatures: row.supplemented_signatures === null ? null : toSignatureList(row.supplemented_signatures),
  };
}

function toPlayerSignatures(row: PlayerSignaturesRow): PlayerSignatures {
  return {
    id: row.id,
    player_id: row.player_id,
    ...toSignatureSets(row),
    updated_at: row.updated_at,
  };
}

export async function getPlayerSignatures(playerId: string): Promise<PlayerSignatures | null> {
  const { data, error } = await supabase
    .from('player_signatures')
    .select('id, player_id, signatures, supplemented_signatures, updated_at')
    .eq('player_id', playerId)
    .maybeSingle();

  if (error) throw error;
  return data ? toPlayerSignatures(data) : null;
}

/**
 * Batch-fetch the signature sets of several players in a single query.
 * Used by standings endpoint to avoid N+1 per-player queries.
 */
export async function getPlayerSignaturesBatch(
  playerIds: string[]
): Promise<Map<string, SignatureSets>> {
  if (playerIds.length === 0) return new Map();

  const { data, error } = await supabase
    .from('player_signatures')
    .select('player_id, signatures, supplemented_signatures')
    .in('player_id', playerIds);

  if (error) throw error;

  const result = new Map<string, SignatureSets>();
  for (const row of data as Pick<PlayerSignaturesRow, 'player_id' | 'signatures' | 'supplemented_signatures'>[]) {
    result.set(row.player_id, toSignatureSets(row));
  }
  return result;
}

/** Every player with a player_signatures row (empty rows included). Throws when the bounded read was cut short. */
export async function listPlayerIdsWithSignatures(): Promise<string[]> {
  const { rows, truncated } = await readBoundedPages<Pick<PlayerSignaturesRow, 'player_id'>>(
    (from, to) => supabase.from('player_signatures').select('player_id').order('player_id').range(from, to),
    { label: 'player signature owners' },
  );
  if (truncated) throw new Error('player_signatures read exceeded its bound');
  return rows.map((row) => row.player_id);
}

/** Store both signature sets of a player (`supplemented` null: viewers who include supplementary records see the live set). */
export async function upsertPlayerSignatures(
  playerId: string,
  signatures: SignaturePokemon[],
  supplemented: SignaturePokemon[] | null,
): Promise<PlayerSignatures> {
  const payload: TablesInsert<'player_signatures'> = {
    player_id: playerId,
    signatures: signatures as unknown as TablesInsert<'player_signatures'>['signatures'],
    supplemented_signatures: supplemented as unknown as TablesInsert<'player_signatures'>['supplemented_signatures'],
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('player_signatures')
    .upsert(payload, { onConflict: 'player_id' })
    .select('id, player_id, signatures, supplemented_signatures, updated_at')
    .single();

  if (error) throw error;
  return toPlayerSignatures(data);
}
