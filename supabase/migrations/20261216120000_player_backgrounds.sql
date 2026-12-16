-- player_backgrounds: a player's background for the Showdown client and their profile header (docs/backgrounds.md).
--
-- One row per player, written only by PUT /api/players/me/background with the live player guard's id. No row means
-- the default: the signature pattern for a player with signatures, off for everyone else (resolved in
-- src/lib/backgrounds/preference.ts, never stored). The row keeps the settings of every kind, so switching kinds and
-- back restores them.
--
-- Security: service-role-only restricted table (RLS enabled, no policies, zero API-role grants). Public profile reads
-- go through the server's tagged read cache, the Showdown client through a credentialed API route.
-- Recycle bin: outside league_trash__inventory(); it references players only.
-- Guest claims: a cosmetic choice is disposable per-player state, so claim_guest_player deletes it with the source
-- account instead of refusing the claim (player_claim_disposable_refs).

BEGIN;

CREATE TABLE public.player_backgrounds (
  player_id uuid PRIMARY KEY REFERENCES public.players(id) ON DELETE CASCADE,
  kind text NOT NULL
    CONSTRAINT player_backgrounds_kind_check CHECK (kind IN ('off', 'native', 'halftone', 'pattern')),
  native_art text
    CONSTRAINT player_backgrounds_native_art_check CHECK (native_art IS NULL OR native_art IN ('horizon', 'ocean', 'shaymin', 'charizards')),
  source text NOT NULL DEFAULT 'signatures'
    CONSTRAINT player_backgrounds_source_check CHECK (source IN ('signatures', 'pick')),
  species text[] NOT NULL DEFAULT '{}'
    CONSTRAINT player_backgrounds_species_check CHECK (cardinality(species) <= 6 AND array_position(species, NULL) IS NULL),
  figure_count smallint NOT NULL DEFAULT 6
    CONSTRAINT player_backgrounds_figure_count_check CHECK (figure_count BETWEEN 1 AND 6),
  arrangement text NOT NULL DEFAULT 'peek'
    CONSTRAINT player_backgrounds_arrangement_check CHECK (arrangement IN ('single', 'poster', 'cards', 'peek')),
  effects text[] NOT NULL DEFAULT '{rings}'
    CONSTRAINT player_backgrounds_effects_check CHECK (effects <@ ARRAY['rays', 'focus', 'rings', 'offset']::text[] AND cardinality(effects) <= 4),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT player_backgrounds_native_needs_art CHECK (kind <> 'native' OR native_art IS NOT NULL),
  CONSTRAINT player_backgrounds_pick_needs_species CHECK (kind <> 'halftone' OR source <> 'pick' OR cardinality(species) >= 1)
);

COMMENT ON TABLE public.player_backgrounds IS
  'A player''s background (Showdown client and profile header). No row: the default from src/lib/backgrounds/preference.ts.';

ALTER TABLE public.player_backgrounds ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.player_backgrounds FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.player_backgrounds TO service_role;

INSERT INTO public.player_claim_disposable_refs (table_ref, reason) VALUES
  ('public.player_backgrounds'::regclass, 'a cosmetic background choice')
ON CONFLICT (table_ref) DO NOTHING;

COMMIT;
