-- Phase-mode seat handover and disposable guest-claim references.
--
-- 1. format_substitute_seat: in phase scope (NOT p_league_scope), check whether p_out still plays in another upcoming
--    or active phase using league_phases / phase_participants when phase_storage_mode() = 'phase', or tournaments /
--    tournament_participants in 'legacy' mode (refusing frozen modes with phase_storage_not_ready). Previously it
--    always queried public.tournaments, which is empty for leagues created in phase mode.
-- 2. player_claim_disposable_refs: register phase_epb_animation_views (the native-phase twin of epb_animation_views)
--    and push_subscriptions (per-device Web Push registrations) so harmless viewer/device state on a fresh account
--    does not block claiming a guest row with 23503 (SOURCE_HAS_ACTIVITY).
--
-- Grants: service_role only (unchanged). No table schema changes.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO public.player_claim_disposable_refs (table_ref, reason) VALUES
  ('public.phase_epb_animation_views'::regclass, 'seen markers of animations (native phase storage)'),
  ('public.push_subscriptions'::regclass, 'per-device Web Push registrations')
ON CONFLICT (table_ref) DO NOTHING;

CREATE OR REPLACE FUNCTION public.format_substitute_seat(
  p_season_id uuid, p_out uuid, p_in uuid, p_league_scope boolean, p_phase_ids uuid[], p_dry_run boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  v_zero     CONSTANT jsonb := jsonb_build_object(
    'relation_links', 0, 'resource_items', 0, 'action_submissions', 0, 'player_attrs', 0, 'track_progress', 0, 'challenges', 0);
  v_phases   uuid[];
  v_key      text;
  v_mode     text;
  v_kept     uuid[];
  v_resource record;
  v_capacity integer;
  v_links    integer := 0;
  v_items    integer := 0;
  v_subs     integer := 0;
  v_attrs    integer := 0;
  v_tracks   integer := 0;
  v_chal     integer := 0;
  v_n        integer;
  v_total    integer := 0;
  v_rows     jsonb;
  v_msg      text;
BEGIN
  IF p_season_id IS NULL OR p_out IS NULL OR p_in IS NULL OR p_league_scope IS NULL OR p_out = p_in THEN
    RAISE EXCEPTION 'invalid_op' USING ERRCODE = 'P0001', DETAIL = jsonb_build_object('op', 'substitute_seat')::text;
  END IF;
  v_phases := coalesce(p_phase_ids, '{}'::uuid[]);
  IF NOT p_league_scope AND cardinality(v_phases) = 0 THEN
    RAISE EXCEPTION 'invalid_op' USING ERRCODE = 'P0001', DETAIL = jsonb_build_object('op', 'substitute_seat')::text;
  END IF;

  -- The relation locks, then the action locks, of every row the call touches (sorted). They are read before the locks, so a
  -- relation or an action that appears meanwhile is not locked here; the revision lock below covers it, because every writer
  -- of such a row holds the season_formats row FOR SHARE from its revision check until it commits.
  FOR v_key IN
    SELECT DISTINCT l.relation_key FROM public.format_relation_links l
     WHERE l.season_id = p_season_id AND (l.from_player_id IN (p_out, p_in) OR l.to_player_id IN (p_out, p_in))
     ORDER BY l.relation_key
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('format_relation:' || p_season_id::text || ':' || v_key, 0));
  END LOOP;
  FOR v_key IN
    SELECT DISTINCT s.action_key FROM public.format_action_submissions s
     WHERE s.season_id = p_season_id AND (s.actor_player_id IN (p_out, p_in) OR s.target_player_id IN (p_out, p_in))
     ORDER BY s.action_key
  LOOP
    PERFORM public.format__lock_action(p_season_id, v_key);
  END LOOP;

  -- The seasons row, then the season_formats row (see format__check_revision): an attach, a detach, an engine switch and a
  -- league delete wait for this call, and so does every writer that checks the revision.
  PERFORM 1 FROM public.seasons s WHERE s.id = p_season_id FOR KEY SHARE;
  PERFORM 1 FROM public.season_formats f WHERE f.season_id = p_season_id FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('attached', false, 'moved', false, 'kept_phase_ids', '[]'::jsonb, 'rows', v_zero, 'total', 0);
  END IF;

  -- A phase-scope call hands the seat over only when `out` is in no other phase that is still to be played.
  IF NOT p_league_scope THEN
    v_mode := public.phase_storage_mode();
    IF v_mode = 'phase' THEN
      SELECT coalesce(array_agg(p.id ORDER BY p.id), '{}'::uuid[]) INTO v_kept
        FROM public.league_phases p
       WHERE p.season_id = p_season_id AND p.status IN ('upcoming', 'active') AND NOT (p.id = ANY (v_phases))
         AND EXISTS (SELECT 1 FROM public.phase_participants pp WHERE pp.phase_id = p.id AND pp.player_id = p_out);
    ELSIF v_mode = 'legacy' THEN
      SELECT coalesce(array_agg(t.id ORDER BY t.id), '{}'::uuid[]) INTO v_kept
        FROM public.tournaments t
       WHERE t.season_id = p_season_id AND t.status IN ('upcoming', 'active') AND NOT (t.id = ANY (v_phases))
         AND EXISTS (SELECT 1 FROM public.tournament_participants tp WHERE tp.tournament_id = t.id AND tp.player_id = p_out);
    ELSE
      RAISE EXCEPTION 'phase_storage_not_ready' USING ERRCODE = 'P0001';
    END IF;
    IF cardinality(v_kept) > 0 THEN
      RETURN jsonb_build_object('attached', true, 'moved', false, 'kept_phase_ids', to_jsonb(v_kept), 'rows', v_zero, 'total', 0);
    END IF;
  END IF;

  PERFORM 1 FROM public.format_challenges c
   WHERE c.season_id = p_season_id AND c.status = 'open' AND c.phase_id = ANY (v_phases)
     AND (c.challenger_id IN (p_out, p_in) OR c.defender_id IN (p_out, p_in))
   ORDER BY c.id FOR UPDATE;
  PERFORM public.format__lock_grants(p_season_id, coalesce((
    SELECT jsonb_agg(jsonb_build_object('resource', u.resource_key, 'player_id', u.holder::text, 'item_id', u.item_id, 'exclusive', u.exclusive))
      FROM (SELECT DISTINCT i.resource_key, h.holder, i.item_id, i.exclusive
              FROM public.format_resource_items i CROSS JOIN (VALUES (p_out), (p_in)) AS h(holder)
             WHERE i.season_id = p_season_id AND i.player_id = p_out) u
  ), '[]'::jsonb));

  -- Collisions, decided under the locks, before the first write.
  IF EXISTS (
       SELECT 1 FROM public.format_relation_links l
        WHERE l.season_id = p_season_id
          AND ((l.from_player_id = p_out AND l.to_player_id = p_in) OR (l.from_player_id = p_in AND l.to_player_id = p_out)))
     OR EXISTS (
       SELECT 1 FROM public.format_relation_links a
         JOIN public.format_relation_links b ON b.season_id = a.season_id AND b.relation_key = a.relation_key
        WHERE a.season_id = p_season_id
          AND ((a.from_player_id = p_out AND b.from_player_id = p_in) OR (a.to_player_id = p_out AND b.to_player_id = p_in)))
  THEN
    RAISE EXCEPTION 'format_substitute_links_collide' USING ERRCODE = 'P0001';
  END IF;
  FOR v_resource IN
    SELECT i.resource_key, sum(i.amount) AS held FROM public.format_resource_items i
     WHERE i.season_id = p_season_id AND i.player_id = p_out GROUP BY i.resource_key ORDER BY i.resource_key
  LOOP
    v_capacity := public.format__resource_capacity(p_season_id, v_resource.resource_key);
    IF v_capacity IS NOT NULL AND v_resource.held + coalesce((
         SELECT sum(i.amount) FROM public.format_resource_items i
          WHERE i.season_id = p_season_id AND i.player_id = p_in AND i.resource_key = v_resource.resource_key), 0) > v_capacity THEN
      RAISE EXCEPTION 'format_substitute_items_collide' USING ERRCODE = 'P0001',
        DETAIL = jsonb_build_object('resource', v_resource.resource_key, 'capacity', v_capacity)::text;
    END IF;
  END LOOP;
  IF EXISTS (
       SELECT 1 FROM public.format_action_submissions a
         JOIN public.format_action_submissions b ON b.season_id = a.season_id AND b.action_key = a.action_key
        WHERE a.season_id = p_season_id AND a.actor_player_id = p_out AND b.actor_player_id = p_in)
     OR EXISTS (
       SELECT 1 FROM public.format_action_submissions s
        WHERE s.season_id = p_season_id
          AND ((s.actor_player_id = p_out AND s.target_player_id = p_in) OR (s.actor_player_id = p_in AND s.target_player_id = p_out)))
  THEN
    RAISE EXCEPTION 'format_substitute_submissions_collide' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.format_player_attrs a
         JOIN public.format_player_attrs b ON b.season_id = a.season_id AND b.attr_key = a.attr_key
        WHERE a.season_id = p_season_id AND a.player_id = p_out AND b.player_id = p_in)
  THEN
    RAISE EXCEPTION 'format_substitute_attrs_collide' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.format_track_progress a
         JOIN public.format_track_progress b ON b.season_id = a.season_id AND b.track_key = a.track_key
        WHERE a.season_id = p_season_id AND a.player_id = p_out AND b.player_id = p_in)
  THEN
    RAISE EXCEPTION 'format_substitute_tracks_collide' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
       SELECT 1 FROM public.format_challenges c
        WHERE c.season_id = p_season_id AND c.status = 'open' AND c.phase_id = ANY (v_phases)
          AND ((c.challenger_id = p_out AND c.defender_id = p_in) OR (c.challenger_id = p_in AND c.defender_id = p_out)))
     OR EXISTS (
       SELECT 1 FROM public.format_challenges a
         JOIN public.format_challenges b ON b.phase_id = a.phase_id AND b.status = 'open'
          AND ((b.challenger_id = p_in AND b.defender_id = CASE WHEN a.challenger_id = p_out THEN a.defender_id ELSE a.challenger_id END)
            OR (b.defender_id = p_in AND b.challenger_id = CASE WHEN a.challenger_id = p_out THEN a.defender_id ELSE a.challenger_id END))
        WHERE a.season_id = p_season_id AND a.status = 'open' AND a.phase_id = ANY (v_phases)
          AND (a.challenger_id = p_out OR a.defender_id = p_out))
  THEN
    RAISE EXCEPTION 'format_substitute_challenges_collide' USING ERRCODE = 'P0001';
  END IF;

  -- The writes run in a subtransaction so a preview (p_dry_run) can report them and roll them back.
  BEGIN
    UPDATE public.format_relation_links SET from_player_id = p_in WHERE season_id = p_season_id AND from_player_id = p_out;
    GET DIAGNOSTICS v_links = ROW_COUNT;
    UPDATE public.format_relation_links SET to_player_id = p_in WHERE season_id = p_season_id AND to_player_id = p_out;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_links := v_links + v_n;

    UPDATE public.format_resource_items SET player_id = p_in WHERE season_id = p_season_id AND player_id = p_out;
    GET DIAGNOSTICS v_items = ROW_COUNT;

    UPDATE public.format_action_submissions
       SET actor_player_id = CASE WHEN actor_player_id = p_out THEN p_in ELSE actor_player_id END,
           target_player_id = CASE WHEN target_player_id = p_out THEN p_in ELSE target_player_id END
     WHERE season_id = p_season_id AND (actor_player_id = p_out OR target_player_id = p_out);
    GET DIAGNOSTICS v_subs = ROW_COUNT;

    UPDATE public.format_player_attrs SET player_id = p_in WHERE season_id = p_season_id AND player_id = p_out;
    GET DIAGNOSTICS v_attrs = ROW_COUNT;
    UPDATE public.format_track_progress SET player_id = p_in WHERE season_id = p_season_id AND player_id = p_out;
    GET DIAGNOSTICS v_tracks = ROW_COUNT;

    UPDATE public.format_challenges
       SET challenger_id = CASE WHEN challenger_id = p_out THEN p_in ELSE challenger_id END,
           defender_id = CASE WHEN defender_id = p_out THEN p_in ELSE defender_id END
     WHERE season_id = p_season_id AND status = 'open' AND phase_id = ANY (v_phases) AND (challenger_id = p_out OR defender_id = p_out);
    GET DIAGNOSTICS v_chal = ROW_COUNT;

    v_total := v_links + v_items + v_subs + v_attrs + v_tracks + v_chal;
    v_rows := jsonb_build_object(
      'relation_links', v_links, 'resource_items', v_items, 'action_submissions', v_subs, 'player_attrs', v_attrs,
      'track_progress', v_tracks, 'challenges', v_chal);

    IF v_total > 0 AND NOT p_dry_run THEN
      -- Any UPDATE of the row fires the revision trigger: plans made for the old holder are refused from here on.
      UPDATE public.season_formats SET engine = engine WHERE season_id = p_season_id;
      INSERT INTO public.format_event_log (season_id, event_key, event, payload, ops, fired_by, fired_at)
      VALUES (p_season_id, 'seat_moved:' || gen_random_uuid()::text, 'seat_moved',
              jsonb_build_object('from', p_out, 'to', p_in, 'rows', v_rows), '[]'::jsonb, NULL, clock_timestamp());
    END IF;
    IF p_dry_run THEN
      RAISE EXCEPTION 'format_substitute_dry_run' USING ERRCODE = 'P0001';
    END IF;
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
    IF v_msg IS DISTINCT FROM 'format_substitute_dry_run' THEN
      RAISE;
    END IF;
  END;

  RETURN jsonb_build_object('attached', true, 'moved', true, 'kept_phase_ids', '[]'::jsonb, 'rows', v_rows, 'total', v_total);
END $$;

REVOKE ALL ON FUNCTION public.format_substitute_seat(uuid, uuid, uuid, boolean, uuid[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.format_substitute_seat(uuid, uuid, uuid, boolean, uuid[], boolean) TO service_role;
COMMENT ON FUNCTION public.format_substitute_seat(uuid, uuid, uuid, boolean, uuid[], boolean) IS
  'Substitution: moves the seat''s format rows of one league from p_out to p_in in one transaction (links on both sides, resource items, action submissions as actor and target, attributes, track steps, open challenges of the handed-over phases), bumps season_formats.revision and logs a seat_moved event when something moved. A phase-scope call moves nothing while p_out keeps another phase that is not completed (reading league_phases/phase_participants in phase mode and tournaments/tournament_participants in legacy mode). Event log, adjustments and checks stay as history. A row of p_in that would collide refuses the call with format_substitute_*_collide (nothing changes). p_dry_run reports the same result and rolls back. Returns jsonb {attached, moved, kept_phase_ids, rows, total}.';

COMMIT;
