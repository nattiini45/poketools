-- Signatures: a second stored slot set per player (CAS-807 follow-up).
--
-- `signatures` holds the slots from live games only. `supplemented_signatures` holds the slots from live games plus
-- the line-up appearances the active format pack keeps outside the match pipeline
-- (`supplementarySignatureAppearances`, docs/format-packs.md "Pack extensions"). A viewer who includes supplementary
-- records sees the second set; NULL means the pack has none for the player, and every viewer sees `signatures`.
--
-- Nullable with no default, so rows written before this column stay NULL (the live set for everyone) until the next
-- signature write or the all_time recompute. The table keeps its RLS and grants (service_role only); a new column
-- inherits the table privileges and no API role holds any.

ALTER TABLE public.player_signatures
  ADD COLUMN supplemented_signatures jsonb
  CONSTRAINT player_signatures_supplemented_is_array
    CHECK (supplemented_signatures IS NULL OR jsonb_typeof(supplemented_signatures) = 'array');

COMMENT ON COLUMN public.player_signatures.supplemented_signatures IS
  'Signature slots from live line-up appearances plus the format pack''s supplementary ones; NULL when the pack has none for the player.';
