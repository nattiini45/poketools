# Gamification Module

## Overview
The Gamification module manages achievement unlocking, streak progression, and signature Pokémon updates.

## File Structure
```
src/lib/gamification/
├── achievements.ts  # Criteria evaluation + unlock persistence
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
- **The live finalize step and every repair rebuild the row** with `recomputeStreaks(playerId)`: it reads the player's whole completed history, replays it with `computeStreaksFromHistory` and replaces the stored row in ONE fenced write. It never reads the stored row, so a second run, the finalize heal and the season reconcile all land on the same numbers, and it grants no achievement and emits no event.
  - **Order**: `compareReplayOrder` (`src/lib/rating/replay-order.ts`, `date_played ?? created_at`, the rating curve's order).
  - **Complete history**: `getCompletedMatchesForRatingReplay` (keyset pages, no row cap) and then ONE paged read of the player's own `battle_stats` (`getPlayerStatTotalsByMatch`, not one read per match) for exactly the history's match ids, whatever their status now. The order matters: a stats read that ran first, or one filtered to completed matches, could miss a match that completes between the two reads while the history (and so the fence) still contains it, and the rebuild would treat that match as stats-less and overwrite the correct row.
  - **A draw** resets both the win and the loss streak.
  - **No battle stats are unknown, not zero.** A match the player has no `battle_stats` row for (a result entered without a replay, an admin settle through `POST /api/admin/matches/[id]/result`) moves the win and loss streaks but leaves the KO and flawless streaks as they are. It is decided per player: with stats for one side only, the other side's KO and flawless streaks stay put. Before this, such a match extended the flawless streak and reset the KO streak.
  - **Test leagues do not count** (`matchCountsForRatings`, one `loadRatingScope()` read per rebuild), the same rule as ratings. Achievements and signatures are NOT scoped this way: they still read all matches, so a test-league match can still count toward them.
  - **The test-league flag moves the rule**: setting `seasons.is_test_season` rebuilds the streak rows of the league's players (`rebuildRatingsAfterTestFlagChange`), so a stored row never keeps counting a match the new flag excludes.
  - **Milestone announcements** need a real rise: the winner's `streak_milestone` is emitted only when the rebuilt win streak is a multiple of five and above the stored one (a rebuild that lands on the value it already held announces nothing).
  - **Fenced write**: RPC `streaks_replace_player` (`20261102130000_streaks_replace_player.sql`, service role only) takes a per-player advisory lock and refuses with SQLSTATE `PT409` (nothing written) when the player's set of completed matches differs from the one the replay read; `recomputeStreaks` then reads again and writes once more (`StreaksStaleError` after the second refusal). There is no zeroing step, so a reader never sees a zeroed row, and two finalizations of one player both end up counted. The code is `PT409`, not 40001: PostgREST never answers a 40001 raised inside a function (the request hangs until the gateway returns 504).
  - **Heal**: `FINALIZE_HEAL_POLICY.streaks` stays `rerun`; the rebuild is replay-safe by construction.
- `updateStreaks()` (read, advance one match, upsert) is not replay-safe and not safe against a concurrent writer; only `POST /api/admin/backfill-gamification` uses it, so its achievement checks see the chronological state, and that route ends with `recomputeStreaks` for every touched player. To rebuild streaks on a live league, run the season reconcile ([Reconcile](./reconcile.md)), never the backfill route (its loop zeroes rows while it runs).

### Signature Engine
- **File**: `signatures.ts`
- **Purpose**: Recompute signature slots from aggregate stats
- **Key Methods**: `updateSignatures()`, `recomputeAllSignatures()`
- **Source**: the all_time `player_aggregates` rows (`getAllTimePlayerAggregates`), `total_brought` per Pokémon: the games in which the Pokémon was sent out at least once, from replay-parsed battle stats. League-phase games (`phase_games`) and standalone games (`games`) both count; a game frozen with `exclude_all_time` (test league or test account) does not. Slot `n` needs the `n`-th most brought Pokémon at `SIGNATURE_THRESHOLDS[n - 1]` (10, 15, 20, 30, 40, 50) or more; ties go to the higher win rate.
- **Writers** (`player_signatures`, one row per player): match finalize and its heal (both players, both storage modes), the admin game edit, delete and match reset of a completed match, the gamification backfill (legacy mode only), and every all_time aggregate rebuild, which ends with `recomputeAllSignatures()` for each player who holds a signature row or now has a Pokémon at the first threshold (`rebuildAggregatesForScope` / `rebuildMixedAggregatesForScope`, after the rebuild lock is released). A rebuild therefore never leaves the slots of the counts it replaced.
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
- `/api/admin/backfill-gamification`

## Usage Examples

```typescript
import { recomputeStreaks } from '@/lib/gamification/streaks';

const changes = await recomputeStreaks(playerId); // StreakChanges (before/after), for announcements
```

## Dormant phase-storage hooks

`recomputeStreaksWithStorage(playerId, storage)` shares the existing replay/retry algorithm. Activated callers lazily import `mixedStreakStorage` from `src/lib/league-phase/rating-streak-streams.ts`; the default `recomputeStreaks` keeps its legacy reads and RPC. The mixed adapter reads both completed streams and their matching stat stores, never both copies of a preserved UUID. RPC `streaks_replace_player_streams` verifies both the completed set and the countable set (including current test-league flags), replaces the shared projection atomically and sets only the last counted source's pointer (`last_match_id` or `last_phase_match_id`).

Signatures already consume shared all-time aggregates and need no phase-specific scan. `checkPhaseAchievements` in `src/lib/league-phase/achievement-streams.ts` reads native match stats, enrollment and rounds, plus shared aggregate/rating/streak/signature projections. It invokes the same achievement evaluation/persistence loop as the legacy entry point, with explicit `phase_id` and `phase_match_id` context. Its competition history combines native phase enrollment and standalone tournament enrollment; it never treats a phase as a synthetic tournament. These explicit hooks are dormant until a caller activates them; no default query or SQL prerequisite changes.

## Testing
- **Test Files**: `src/lib/gamification/__tests__/` (4 test files): `streaks.test.ts` (compute rules, rebuild, retry), `achievements.test.ts`, `signatures.test.ts` and `signatures-phase-mode.local.test.ts` (`npm run test:db`, phase pass: an admin all_time rebuild counts league-phase games and recomputes the signatures, a league delete rebuild leaves no stale slot); plus `src/lib/supabase/queries/__tests__/streaks-replace.test.ts` (RPC wrapper, paged stats read), `streaks-replace.local.test.ts` (`npm run test:db`: fence refusal, two concurrent finalizes both counted, replay safety)
- **Testing Approach**: Pure compute tests, mocked-reader rebuild tests (history over 1,000 matches), a local-stack concurrency suite, plus route-level and match-completion integration testing

## Related Modules
- [Match Module](./match.md)
- [Rating Module](./rating.md)
- [Supabase Module](./supabase.md)
