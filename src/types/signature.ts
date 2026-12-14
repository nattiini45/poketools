export interface SignaturePokemon {
  pokemon_name: string;
  /** Line-up appearances: the games the Pokémon was in the player's line-up (plus supplementary ones in the supplemented set). */
  games_played: number;
  win_rate: number; // 0-1, live games only
  total_kos: number; // live games only
  slot_number: number; // 1-6
  unlocked_at: string; // ISO date
}

/**
 * The two stored signature sets of a player: `signatures` from live games only, and `supplemented_signatures` from
 * live games plus the line-up appearances the active pack keeps outside the match pipeline (null when the pack has none
 * for the player; a viewer who includes supplementary records then sees the live set).
 */
export interface SignatureSets {
  signatures: SignaturePokemon[];
  supplemented_signatures: SignaturePokemon[] | null;
}

export interface PlayerSignatures extends SignatureSets {
  id: string;
  player_id: string;
  updated_at: string;
}

export const SIGNATURE_THRESHOLDS = [10, 15, 20, 30, 40, 50] as const;
