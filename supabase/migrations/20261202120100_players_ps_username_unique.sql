-- One player per Pokémon Showdown identity.
--
-- The self-hosted Showdown login assertion (POST /api/showdown/assertion) signs the
-- Showdown ID of players.ps_username, and the battle webhook maps a Showdown ID back
-- to exactly one player. Two players whose usernames normalise to the same ID
-- (toID: lowercase, every character outside [a-z0-9] removed) would share one
-- Showdown account, so the ID is unique among players that set a username.
--
-- Blank usernames ('' is the column default) and names with no ID characters stay
-- unconstrained; they have no Showdown ID to collide on.
-- Write paths map a 23505 on this index to the 409 `ps_username_taken`
-- (playerWriteError in src/lib/supabase/queries/players.ts).

BEGIN;

DO $$
DECLARE
  dup_groups integer;
BEGIN
  SELECT count(*) INTO dup_groups
  FROM (
    SELECT regexp_replace(lower(ps_username), '[^a-z0-9]', '', 'g') AS showdown_id
    FROM public.players
    WHERE ps_username IS NOT NULL
      AND regexp_replace(lower(ps_username), '[^a-z0-9]', '', 'g') <> ''
    GROUP BY 1
    HAVING count(*) > 1
  ) d;

  IF dup_groups > 0 THEN
    RAISE EXCEPTION 'players_ps_username_showdown_id_key: % Showdown ID(s) are held by more than one player; resolve them before applying this migration', dup_groups;
  END IF;
END
$$;

CREATE UNIQUE INDEX players_ps_username_showdown_id_key
  ON public.players ((regexp_replace(lower(ps_username), '[^a-z0-9]', '', 'g')))
  WHERE ps_username IS NOT NULL
    AND regexp_replace(lower(ps_username), '[^a-z0-9]', '', 'g') <> '';

COMMIT;
