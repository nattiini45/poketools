# Gamification Module

## Overview
The Gamification module manages achievement unlocking, streak progression, and signature Pokémon updates.

## File Structure
```
src/lib/gamification/
├── achievements.ts  # Criteria evaluation + unlock persistence
├── signature-sets.ts  # Which stored signature set a viewer sees
├── signatures.ts  # Signature slot recomputation
└── streaks.ts  # Streak updates and recomputation
```

## Core Functions/Classes

### Achievement Engine
- **File**: `achievements.ts`
- **Purpose**: Evaluate criteria and unlock achievements
- **Key Methods**: `checkAchievements()`

### Streak Engine
- **File**: `streaks.ts`
- **Purpose**: Compute and store player streak records
- **Key Methods**: `recomputeStreaks()`, `computeStreaksFromHistory()` (pure), `advanceStreaks()` (pure, one match), `updateStreaks()` (incremental, backfill only)
- **The live finalize step and every repair rebuild the row** from the player's whole completed history: replay with `computeStreaksFromHistory`, then replace the stored row in ONE fenced write. The result never depends on the stored row, so a second run, the finalize heal and the season reconcile all land on the same numbers, and the rebuild grants no achievement and emits no event. Which matches it reads depends on the rating storage mode ([Rating, "Storage mode"](./rating.md#storage-mode)):
  - `legacy` mode: `recomputeStreaks(playerId)`, over the standalone `matches` stream.
  - `phase` mode: `recomputeStreaksWithStorage(playerId, mixedStreakStorage)` (`src/lib/league-phase/rating-streak-streams.ts`), over `matches` and `phase_matches`, written through RPC `streaks_replace_player_streams`. `recomputeStreaks` itself refuses here, and in any other non-`legacy` stored mode, with `LegacyRatingReplayRefusedError` (HTTP 409, code `legacy_rating_replay_refused`, nothing written).
  - **Order**: `compareReplayOrder` (`src/lib/rating/replay-order.ts`, `date_played ?? created_at`, the rating curve's order).
  - **Complete history** (the legacy readers; the mixed storage reads both streams and their stat tables the same way): `getCompletedMatchesForRatingReplay` (keyset pages, no row cap) and then ONE paged read of the player's own `battle_stats` (`getPlayerStatTotalsByMatch`, not one read per match) for exactly the history's match ids, whatever their status now. The order matters: a stats read that ran first, or one filtered to completed matches, could miss a match that completes between the two reads while the history (and so the fence) still contains it, and the rebuild would treat that match as stats-less and overwrite the correct row.
  - **A draw** resets both the win and the loss streak.
  - **No battle stats are unknown, not zero.** A match the player has no `battle_stats` row for (a result entered without a replay, an admin settle through `POST /api/admin/matches/[id]/result`) moves the win and loss streaks but leaves the KO and flawless streaks as they are. It is decided per player: with stats for one side only, the other side's KO and flawless streaks stay put. Before this, such a match extended the flawless streak and reset the KO streak.
  - **Test leagues do not count** (`matchCountsForRatings`, one `loadRatingScope()` read per rebuild), the same rule as ratings. Achievements and signatures are NOT scoped this way: they still read all matches, so a test-league match can still count toward them.
  - **The test-league flag moves the rule**: setting `seasons.is_test_season` rebuilds the streak rows of the league's players (`rebuildRatingsAfterTestFlagChange`), so a stored row never keeps counting a match the new flag excludes.
  - **Milestone announcements** need a real rise: the winner's `streak_milestone` is emitted only when the rebuilt win streak is a multiple of five and above the stored one (a rebuild that lands on the value it already held announces nothing).
  - **Fenced write** (legacy mode; the phase-mode RPC raises the same `PT409` fence, see "Phase-storage hooks"): RPC `streaks_replace_player` (`20261102130000_streaks_replace_player.sql`, service role only) takes a per-player advisory lock and refuses with SQLSTATE `PT409` (nothing written) when the player's set of completed matches differs from the one the replay read; `recomputeStreaks` then reads again and writes once more (`StreaksStaleError` after the second refusal). There is no zeroing step, so a reader never sees a zeroed row, and two finalizations of one player both end up counted. The code is `PT409`, not 40001: PostgREST never answers a 40001 raised inside a function (the request hangs until the gateway returns 504).
  - **Heal**: `FINALIZE_HEAL_POLICY.streaks` stays `rerun`; the rebuild is replay-safe by construction.
- `updateStreaks()` (read, advance one match, upsert) is not replay-safe and not safe against a concurrent writer; only `POST /api/admin/backfill-gamification` uses it, so its achievement checks see the chronological state, and that route ends with `recomputeStreaks` for every touched player. The route replays the legacy stream only and refuses in `phase` mode before any write (same 409). To rebuild streaks on a live league, run the season reconcile ([Reconcile](./reconcile.md)), never the backfill route (its loop zeroes rows while it runs).

### Signature Engine
- **File**: `signatures.ts`
- **Purpose**: Recompute signature slots from aggregate stats
- **Key Methods**: `updateSignatures()`, `recomputeAllSignatures()`
- **Source**: the all_time `player_aggregates` rows (`getAllTimePlayerAggregates`), `total_appearances` per Pokémon: the games in which the Pokémon was in the player's line-up (one replay-parsed `battle_stats` row per team member), whether it switched in or not. League-phase games (`phase_games`) and standalone games (`games`) both count; a game frozen with `exclude_all_time` (test league or test account) does not. Slot `n` needs the Pokémon with the `n`-th most line-up appearances at `SIGNATURE_THRESHOLDS[n - 1]` (10, 15, 20, 30, 40, 50) or more; ties go to the higher win rate. `games_played` of a slot is that count; `win_rate` and `total_kos` come from live games only.
- **Two stored sets**: `player_signatures.signatures` from live games, and `supplemented_signatures` from live games plus the active format pack's line-up appearances (`supplementarySignatureAppearances`, [Format packs](./format-packs.md), "Pack extensions"); NULL when the pack has none for the player. Both are written together by `updateSignatures`; a failed pack read fails the write as a whole. Which set a viewer sees is decided per request after the cached reads (`signaturesIncludeSupplement()` + `selectSignatureSet()`): the pack's `includeSupplementaryRecords` for the viewer, the live set without a provider. The Global Ratings table (`/insights`, `GET /api/ratings`), the profile page and `GET /api/players/[id]/profile`, `/public-profile` and `GET /api/signatures/[playerId]` follow the viewer; the second set never leaves the server. Broadcast graphics and the caster data (no viewer), achievements (`signature_slots`) and AI context read the live set. Two stored sets instead of read-time computation: the Global Ratings table shows every rated player's slots, and computing them per render would read every player's all_time counts (the pre-computed aggregates rule).
- **Writers** (`player_signatures`, one row per player): match finalize and its heal (both players, both storage modes), the admin game edit, delete and match reset of a completed match, the gamification backfill (legacy mode only), a pack's own writes that change its appearances (the maintainers' pack recomputes the players of an identity link), and every all_time aggregate rebuild, which ends with `recomputeAllSignatures()` for each player who holds a signature row, now has a Pokémon at the first threshold, or has pack appearances (`supplementarySignaturePlayers`) (`rebuildAggregatesForScope` / `rebuildMixedAggregatesForScope`, after the rebuild lock is released). A rebuild therefore never leaves the slots of the counts it replaced. The counts are committed by then, so a failed recompute does not fail the rebuild: a player whose write fails is logged (`signature_recompute_player_failed`) and skipped, and the rebuild result carries `signatureRecomputeError: 'signature_recompute_failed'` (plus `signaturesFailed` when the players to visit were read), logged with the same code. The next all_time rebuild, or the player's next completed match, recomputes the slots.
- **Storage mode**: in `phase` mode a league or all_time scope rebuild goes through the mixed rebuild, which counts `phase_games` and `games`; `rebuildAggregatesForScope` routes there itself, so the admin data tools (`POST /api/admin/aggregates`) cannot rebuild all_time from standalone games alone. Before this, each all_time rebuild in phase mode dropped every league-phase game from the counts signatures read.

## Data Flows
- **Input**: Completed match context + battle stats + rating/aggregate state
- **Processing**:
  1. Update rating/streak/signature baselines
  2. Build achievement criteria context
  3. Unlock eligible achievements
- **Output**: Updated gamification state and unlock payloads

## Dependencies
- **External Libraries**: None
- **Internal Modules**:
  - [Match Module](./match.md)
  - [Rating Module](./rating.md)
  - [Supabase Module](./supabase.md)

## API Routes
- `/api/achievements`
- `/api/achievements/[playerId]`
- `/api/streaks/[playerId]`
- `/api/streaks/leaderboard`
- `/api/signatures/[playerId]`
- `/api/admin/achievements`
- `/api/admin/achievements/[id]`
- `/api/admin/backfill-gamification` (refuses in `phase` mode)

## Usage Examples

Both calls return `StreakChanges` (before/after, for announcements). Pick by the stored storage mode (`resolveRatingStorageMode()`, `src/lib/rating/storage-mode.ts`):

```typescript
import { recomputeStreaks, recomputeStreaksWithStorage } from '@/lib/gamification/streaks';
import { mixedStreakStorage } from '@/lib/league-phase/rating-streak-streams';
import { resolveRatingStorageMode } from '@/lib/rating/storage-mode';

const changes = (await resolveRatingStorageMode()) === 'phase'
  ? await recomputeStreaksWithStorage(playerId, mixedStreakStorage)
  : await recomputeStreaks(playerId); // throws outside legacy mode
```

## Phase-storage hooks

`recomputeStreaksWithStorage(playerId, storage)` shares the existing replay/retry algorithm. Its callers pass `mixedStreakStorage` from `src/lib/league-phase/rating-streak-streams.ts`: the `phase`-mode standalone finalizer (`src/lib/match/finalize.ts`) and tournament correction pipeline (`src/lib/pkmn/game-pipeline.ts`), the league-phase finalizer and match services, the league delete/restore rebuild, the test-flag rebuild, the season reconcile and the streaks-only reconcile ([Reconcile](./reconcile.md#storage-mode)). The default `recomputeStreaks` keeps its legacy reads and RPC and runs only in `legacy` mode. The mixed adapter reads both completed streams and their matching stat stores, never both copies of a preserved UUID. RPC `streaks_replace_player_streams` verifies both the completed set and the countable set (including current test-league flags), replaces the shared projection atomically and sets only the last counted source's pointer (`last_match_id` or `last_phase_match_id`).

Signatures already consume shared all-time aggregates and need no phase-specific scan. `checkPhaseAchievements` in `src/lib/league-phase/achievement-streams.ts` (called by league-phase finalization) reads native match stats, enrollment and rounds, plus shared aggregate/rating/streak/signature projections. It invokes the same achievement evaluation/persistence loop as the legacy entry point, with explicit `phase_id` and `phase_match_id` context. Its competition history combines native phase enrollment and standalone tournament enrollment; it never treats a phase as a synthetic tournament. The standalone phase-mode finalizer calls `checkMixedTournamentAchievements` from the same module.

## Testing
- **Test Files**: `src/lib/gamification/__tests__/` (6 test files): `streaks.test.ts` (compute rules, rebuild, retry), `achievements.test.ts`, `signatures.test.ts` (line-up basis, the supplemented set, the recompute), `signature-sets.test.ts` (the set per switch state), `signatures-phase-mode.local.test.ts` (`npm run test:db`, phase pass: an admin all_time rebuild counts league-phase games and recomputes the signatures, a league delete rebuild leaves no stale slot) and `signatures-line-up.local.test.ts` (`npm run test:db`: a Pokémon in the line-up but rarely switched in holds its slot; the supplemented set is stored, NULL without appearances, and the column holds only an array or NULL); plus `src/lib/supabase/queries/__tests__/streaks-replace.test.ts` (RPC wrapper, paged stats read), `streaks-replace.local.test.ts` (`npm run test:db`: fence refusal, two concurrent finalizes both counted, replay safety)
- **Testing Approach**: Pure compute tests, mocked-reader rebuild tests (history over 1,000 matches), a local-stack concurrency suite, plus route-level and match-completion integration testing

## Related Modules
- [Match Module](./match.md)
- [Rating Module](./rating.md)
- [Supabase Module](./supabase.md)
