-- Self-hosted Pokémon Showdown battle webhook idempotency & inbox table (Step 3.4).
--
-- Security: service-role-only restricted table (RLS enabled, zero API-role grants).
-- Recycle bin: outside league_trash__inventory(); a uuid `id` (league_trash__capture keys pointer rows on it) and nullable ON DELETE SET NULL pointers
-- into matches, games, phase_matches, and phase_games are declared in league_trash__pointers()
-- with relink = true so battle history outlives a league delete and relinks on restore.

BEGIN;

CREATE TABLE public.showdown_battles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  battle_id text NOT NULL UNIQUE,
  format_id text NOT NULL,
  p1_userid text NOT NULL,
  p2_userid text NOT NULL,
  winner_userid text,
  ended_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'received'
    CHECK (status IN ('received', 'recorded', 'unmatched', 'ambiguous', 'roster_violation', 'failed')),
  match_id uuid REFERENCES public.matches(id) ON DELETE SET NULL,
  game_id uuid REFERENCES public.games(id) ON DELETE SET NULL,
  phase_match_id uuid REFERENCES public.phase_matches(id) ON DELETE SET NULL,
  phase_game_id uuid REFERENCES public.phase_games(id) ON DELETE SET NULL,
  error_code text,
  error_detail text,
  raw_log text NOT NULL,
  payload_meta jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX showdown_battles_status_received_idx
  ON public.showdown_battles (status, received_at DESC);

CREATE INDEX showdown_battles_match_id_idx
  ON public.showdown_battles (match_id)
  WHERE match_id IS NOT NULL;

CREATE INDEX showdown_battles_phase_match_id_idx
  ON public.showdown_battles (phase_match_id)
  WHERE phase_match_id IS NOT NULL;

ALTER TABLE public.showdown_battles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.showdown_battles FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.showdown_battles TO service_role;

CREATE OR REPLACE FUNCTION public.league_trash__pointers()
RETURNS TABLE (rel text, col text, parent text, pred text, relink boolean)
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT * FROM (VALUES
    ('cast_sessions',     'season_id',           'seasons',     'season_id = $1',                                        true),
    ('cast_sessions',     'tournament_id',       'tournaments', 'tournament_id IN {phases}',                             true),
    ('cast_sessions',     'match_id',            'matches',     'match_id IN {matches}',                                 true),
    ('agent_suggestions', 'match_id',            'matches',     'match_id IN {matches}',                                 true),
    ('teams',             'match_id',            'matches',     'match_id IN {matches} AND id NOT IN {teams}',           true),
    ('teams',             'forked_from_team_id', 'teams',       'forked_from_team_id IN {teams} AND id NOT IN {teams}',  true),
    ('player_streaks',    'last_match_id',       'matches',     'last_match_id IN {matches}',                            false),
    ('cast_sessions',     'phase_id',            'league_phases', 'phase_id IN {native_phases}',                         true),
    ('cast_sessions',     'phase_match_id',      'phase_matches', 'phase_match_id IN {phase_matches}',                   true),
    ('agent_suggestions', 'phase_match_id',      'phase_matches', 'phase_match_id IN {phase_matches}',                   true),
    ('teams',             'phase_match_id',      'phase_matches', 'phase_match_id IN {phase_matches} AND id NOT IN {teams}', true),
    ('teams',             'forked_from_phase_team_id', 'phase_teams', 'forked_from_phase_team_id IN {phase_teams} AND id NOT IN {teams}', true),
    ('phase_teams',       'forked_from_team_id', 'teams',       'forked_from_team_id IN {teams} AND id NOT IN {phase_teams}', true),
    ('phase_teams',       'forked_from_phase_team_id', 'phase_teams', 'forked_from_phase_team_id IN {phase_teams} AND id NOT IN {phase_teams}', true),
    ('player_streaks',    'last_phase_match_id', 'phase_matches', 'last_phase_match_id IN {phase_matches}',              false),
    ('showdown_battles',  'match_id',            'matches',       'match_id IN {matches}',                               true),
    ('showdown_battles',  'game_id',             'games',         'game_id IN {games}',                                  true),
    ('showdown_battles',  'phase_match_id',      'phase_matches', 'phase_match_id IN {phase_matches}',                   true),
    ('showdown_battles',  'phase_game_id',       'phase_games',   'phase_game_id IN {phase_games}',                      true)
  ) AS v(rel, col, parent, pred, relink)
$$;

REVOKE ALL ON FUNCTION public.league_trash__pointers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.league_trash__pointers() TO service_role;

COMMIT;
