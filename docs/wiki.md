# Wiki Module

## Overview
The Wiki / Encyclopaedia system provides entry pages for every Pokémon move, item, ability, and tera type. Data comes from `@pkmn/dex` (hard facts) and `wiki_notes` table (community-sourced competitive analysis). All wiki pages are public for SEO. Each entry is also available as an OBS overlay.

## File Structure
```
src/types/wiki.ts                              # WikiEntityType, WikiNote, WikiMoveEntry, etc.
src/lib/supabase/queries/wiki-notes.ts         # CRUD/moderation for wiki_notes + reports
src/lib/wiki/                                  # Entry builders, index/detail reads, note services + machines, search/sort
├── entries.ts                               # Shared WikiMoveEntry / Item / Ability builders
├── index-rows.server.ts                     # Index-table rows + per-entity detail getters (server)
├── item-category.ts                         # WIKI_ITEM_CATEGORIES + facet keys
├── localize-entry.server.ts                 # localizeWikiEntry: entry text in the data locale
├── moderation.ts                            # Simple automated note scan
├── native-phase-services.ts                 # Wiki note service bindings for native phases
├── note-moderation-state.ts                 # noteModerationMachine: note approve/reject lifecycle
├── note-report-state.ts                     # noteReportMachine: report queue lifecycle
├── phase-public.ts                          # Public note/report DTO mappers
├── phase-services.ts                        # Phase-side wiki note store (schemas, deps, versioning)
├── search-result.ts                         # Search-result labels + wiki paths
└── sort.ts                                  # compareWikiSortValues: locale-aware index-table sort
src/lib/pkmn/dex.ts                            # Extended: getAllMoves(), getAllItems(), getAllAbilities()
src/app/api/wiki/
├── moves/[name]/route.ts                      # GET: move details + approved notes
├── items/[name]/route.ts                      # GET: item details + approved notes
├── abilities/[name]/route.ts                  # GET: ability details + approved notes
├── search/route.ts                            # GET: cross-entity search
├── notes/route.ts                             # POST: submit community note
├── notes/[id]/route.ts                        # PATCH/DELETE: edit (re-queues for authors)/approve/reject (also unpublishes)/delete note
└── notes/[id]/report/route.ts                 # POST: report approved note
src/app/api/admin/wiki/
├── notes/route.ts                             # GET: moderation queue
└── reports/route.ts                           # GET/PATCH: note report queue
src/app/admin/wiki/page.tsx                    # Admin moderation queue UI
src/components/wiki/
├── WikiMoveContent.tsx                        # Move entry content (layout-agnostic)
├── WikiItemContent.tsx                        # Item entry content
├── WikiAbilityContent.tsx                     # Ability entry content
├── WikiNotesSection.tsx                       # Community notes display + submission form
├── WikiHeader.tsx                             # Title with the Weakness Policy icon, wiki search, section tabs (skewed plates); in the /wiki layout and on /pokemon/[name]
├── WikiIndexTable.tsx                         # Index table on the @fluid table: URL state, facets (a bottom sheet on phones), row cards below 768 px
├── WikiParts.tsx                              # Shared layout pieces: hero panel, hairline section, stat strip, definition grid, empty state, usage bar
├── WikiLinkList.tsx                           # Entry links on one surface with the @fluid hover highlight
├── WikiSearchBar.tsx                          # Search input with dropdown results
├── WikiAttribution.tsx                        # Footer credit for the German Pokémon names and game texts
├── WikiDescFallbackTag.tsx                    # "EN" tag next to a description without German game text
├── WikiMoveUsageStats.tsx                     # Usage stats table of a move entry
└── WikiUsageStats.tsx                         # Usage stats table of an item entry
src/app/(public)/wiki/
├── layout.tsx                                 # WikiHeader above every wiki page, the PokeAPI credit below
├── page.tsx                                   # Wiki home: intro + the five section tiles
├── pokemon/page.tsx                           # Species index (detail at /pokemon/[name])
├── moves/[name]/page.tsx                      # Move entry
├── items/[name]/page.tsx                      # Item entry
├── abilities/[name]/page.tsx                  # Ability entry
└── tera/[type]/page.tsx                       # Tera type entry
src/app/creator/wiki/[[...rest]]/page.tsx      # Redirect → /wiki/*
src/app/(broadcast)/broadcast/wiki/            # OBS overlay versions (see broadcast.md)
├── pokemon/[name]/page.tsx
├── moves/[name]/page.tsx
├── items/[name]/page.tsx
├── abilities/[name]/page.tsx
└── tera/[type]/page.tsx
supabase/migrations/20260608100000_baseline_professional_schema.sql   # creates wiki_notes
```

## Core Data Sources

### Hard Data (from @pkmn/dex — server-side only)
- `getMove(name, gen)` → name, type, category, basePower, accuracy, pp, priority, desc, flags
- `getItem(name, gen)` → name, desc, shortDesc, generation
- `getAbility(name, gen)` → name, desc, shortDesc, generation, rating
- `getSpecies(name, gen)` → name, types, baseStats, abilities

### Name segments
- A detail page, its `generateMetadata`, its overlay and its API route read the `[name]` / `[type]` / `[species]` / `[pokemon]` segment through `decodeRouteParam` (`src/lib/utils/route-param.ts`), never `decodeURIComponent`. Next 16 hands a page component the segment still percent-encoded ("Mr.%20Mime") but `generateMetadata` and route handlers the decoded value ("Zygarde-10%"), and decoding that value again threw `URIError` for Zygarde-10%. `decodeRouteParam` decodes once when the value is valid percent-encoding and otherwise keeps it; `src/lib/utils/__tests__/route-param.test.ts` checks every dex name in both forms and fails on a `decodeURIComponent(` call in any file under a dynamic segment of `src/app`. A page that puts its segment into a URL again (the `/wiki/pokemon/[name]` redirects) encodes the decoded value, `encodeURIComponent(decodeRouteParam(name))`; the same test fails on a page or layout that passes a name it destructured from `await params` straight to `encodeURIComponent`.

### Community Notes (from wiki_notes table)
- Scoped by `entity_type` + `entity_name`
- Filterable by `scope_type` (global/tournament/league) + `scope_id`
- Require approval (`approved: boolean`) before display
- Pending/rejected states are reviewed through `/admin/wiki`
- Reports are stored in `wiki_note_reports` and reviewed by admins
- AI-generated insights are optional and deprioritized

### Usage Stats
- Pokémon usage from `aggregates` table (pre-computed)
- Move/item/ability usage from `battle_stats.moves_used` (targeted server-side reads, allowed per hard rules)

## Wiki Notes Table
```sql
wiki_notes (
  id, entity_type, entity_name, author_id,
  content, scope_type, scope_id, approved,
  approved_by, approved_at, rejected_by, rejected_at,
  rejection_reason, moderation_flags,
  resubmission_blocked_at, resubmission_blocked_by,
  created_at, updated_at
)

wiki_note_reports (
  id, note_id, reporter_id, reason, details,
  status, created_at, updated_at
)
```

## Moderation Flow
1. Player submits note through `/api/wiki/notes`; note is created with `approved=false` and automated scan flags.
2. Admin reviews pending notes at `/admin/wiki`.
3. Approval sets `approved=true`, records moderator metadata, and makes the note visible through `getApprovedNotes()`. API roles have no public table privileges; RLS is defense-in-depth, not a browser read path.
4. Rejection records moderator metadata and keeps the note non-public.
5. Approved notes can be reported through `/api/wiki/notes/[id]/report`; reports are reviewed from the admin queue.
6. An author's edit (`PATCH /api/wiki/notes/[id]` with `content`) puts the note back in the pending queue: `updateNote(id, content, 'author')` sets `approved=false`, clears the approval and rejection fields and re-runs the automated scan in one atomic UPDATE, so edited text is never public before a moderator has seen it. A site admin's edit (`'moderator'`) re-scans the text but keeps the note's status. The audit entry `wiki.note.update` records `requeued` and `was_approved`.
7. A reported note that is still approved can be unpublished from its report card in `/admin/wiki` ("Unpublish note"). It uses the existing admin reject action (`PATCH /api/wiki/notes/[id]` with `rejected: true` and an optional reason, audited as `wiki.note.reject` with `was_approved`) and then closes that report as reviewed. Other open reports on the same note stay open and show that the note is no longer public.
8. **Block from resubmitting (superadmin only).** Unlimited resubmission of a rejected note is not intended, so the superadmin (`isSuperadmin`, the configured superadmin identity; plain site admins are not enough) can close a rejected note for good. In `/admin/wiki` the "Rejected" view lists rejected notes; the superadmin sees a "Block from resubmitting" button on each (behind a confirmation that says it is final for the author), a "Blocked" badge marks blocked notes for every admin, and "Allow resubmitting" lifts the block again. The request is `PATCH /api/wiki/notes/[id]` with the strict body `{ "block_resubmission": boolean }` (no other field is accepted with it), audited as `wiki.note.block_resubmission` / `wiki.note.unblock_resubmission`.
   - Only a rejected note can be blocked (409 `wiki_note_block_not_rejected` otherwise); a non-superadmin gets 403 `wiki_note_block_superadmin_only`; repeating the current state is a no-op. Blocking writes only `resubmission_blocked_at` / `resubmission_blocked_by`, so the note stays rejected and non-public.
   - An author's edit of a blocked note is refused with 403 `wiki_note_resubmission_blocked` ("A moderator closed this note for resubmission", localized) and re-queues nothing. The author's UPDATE itself filters on `resubmission_blocked_at IS NULL`, so a block that lands between the route's check and the write still wins. A site admin's own edit (`'moderator'`) is not affected.
   - Approving a note clears the block in the same UPDATE; the table CHECK `wiki_notes_resubmission_block_rejected_check` allows a block only on a rejected, not-approved note. Deleting a blocked note stays possible for its author and for admins.
   - The block is not part of the public note shape: `toWikiNote` includes the two fields only on a blocked note, and public reads return approved notes only. Migration: `20261025090000_wiki_note_resubmission_block.sql`.

### Moderation guarantees
- Public reads only return `approved = true` rows (`getApprovedNotes()` filters on it), so a pending, rejected or re-queued note is never shown.
- The update path takes the editor mode as a required argument, so no caller can edit note text without choosing whether the edit re-queues the note.
- A rejected note edited by its author is re-queued as well; that is the resubmit path, unless the superadmin blocked it (step 8).
- Only the superadmin identity can block or unblock; the route checks `isSuperadmin(await getSession())` after the live `requireAdmin()`, and the admin page only uses the same check to decide which buttons to show.
- The moderation states (pending, approved, rejected, blocked) and the report statuses (open, reviewed, dismissed) are state machines: `noteModerationMachine` / `noteModerationState(note)` in `src/lib/wiki/note-moderation-state.ts` and `noteReportMachine` in `src/lib/wiki/note-report-state.ts` (diagrams in `docs/state-machines.md`). The admin panel derives its buttons from them.
- A moderator's approve or reject is a compare-and-set: the panel sends `expected_state` and `expected_updated_at` (the note as loaded), and the UPDATE filters on that state and `updated_at`. A note that changed since (the author edited the text, another moderator decided) is refused with 409 `wiki_note_changed`; a verdict that is not a move from the note's state (approving an approved note, rejecting a rejected one) with 409 `state_transition_invalid`. A caller that sends neither field is checked against the route's own read.
- Closing a report reads its status and writes with `.eq('status', from)`: reviewed and dismissed are not swapped (409 `state_transition_invalid`), a moderator cannot reopen a report (403 `state_transition_forbidden`; the reporter reopens it by reporting again), a report closed by someone else between the read and the write answers 409 `wiki_report_changed`, and an unknown id 404 `wiki_report_not_found`. Repeating the same close is allowed.

## Dormant phase-owned notes

`src/types/phase-wiki.ts`, `src/lib/supabase/queries/phase-wiki-notes.ts` and `src/lib/wiki/phase-services.ts` implement a separate native store. Notes carry a non-null `phase_id`; reports belong to their note. No tournament or generic scope alias is synthesized. Existing wiki routes and queries remain unchanged and do not read native tables or require the native RPC migration. The existing phase-storage SQL fence remains authoritative; nothing here selects or activates a storage generation.

`createPhaseWikiServices` requires explicit storage, `requireActor(phaseId)`, `assertPublicPhase(phaseId)` and `invalidate(phaseId)` ports. Assembly must bind live identity and phase visibility checks, distinguish site-admin status from resource-admin access, and verify the superadmin identity live. Resource-admin access alone grants no moderation, queue access, moderator editing or superadmin blocking. The signed-in author may edit/delete their own note; site admins may edit/delete any note. Public listing first checks phase visibility. Native routes must add the existing write rate limits, safe error responses and audit events; the factory is not a route or an auth helper. Invalidation must expire native phase and league wiki consumers after each committed mutation before activation.

`createNativePhaseWikiServices(invalidate)` supplies the real native storage, live `requireAuth()` identity and superadmin decision, and phase existence (phases have no private visibility flag). It performs no read when constructed. The P5 HTTP assembly binds the same live identity and native store to the verified league and phase pair, then calls `expirePhaseReads` after each successful mutation. A phase administrator remains an ordinary note author unless the live identity is also a site administrator.

### Native phase API checkpoint

All routes are under `/api/seasons/[id]/phases/[phaseId]/wiki/notes` and require a live registered player in good standing. The league and phase UUIDs must identify a real native phase owned by that league; item routes also scope the note to that phase. There is no legacy fallback. `legacy` returns 404 without querying either wiki store. `frozen_legacy` returns 503 without querying the phase store. `frozen_phase` permits listing the frozen native snapshot but returns 503 for writes before any phase or wiki store access. Applying this code does not select a storage mode.

| Method and suffix | Input | Success |
| --- | --- | --- |
| `GET` | `entity_type` and `entity_name` query parameters | 200, approved public-note projection only; no edge cache |
| `POST` | `entity_type`, `entity_name`, `content` | 201, pending note ID, phase ID, approval flag and timestamps |
| `PATCH /[noteId]` | `content` only | 200, `updated` and `requeued`; authors requeue, site admins retain state |
| `DELETE /[noteId]` | No body | 200, `deleted` |
| `POST /[noteId]/report` | `reason` and optional `details` | 201, report receipt (ID, status and timestamps only) |

Create and report share the existing per-player `wiki-notes` and `wiki-report` buckets (10 per 24 hours each); edit/delete retain the global routes’ policy of no separate wiki-specific bucket. Every committed write records its matching `wiki.note.*` audit event with both scope IDs and expires the phase and league tags. The native scoped routes never use the legacy unscoped reader.

### Native phase moderation API checkpoint

These routes are under `/api/seasons/[id]/phases/[phaseId]/wiki/moderation`. They require live site-admin access; league or phase administration alone grants none. They use the same league/phase and storage-mode gates as the registered-player routes. Queues are uncached and paginated in stable newest-first order. The legacy moderation UI is unchanged.

| Method and suffix | Input and behavior |
| --- | --- |
| `GET /notes` | Optional `status=pending\|approved\|rejected\|all` (default `pending`); `rejected` includes blocked notes. |
| `GET /reports` | Optional `status=open\|reviewed\|dismissed` (default all); includes the reported note for review. |
| `PATCH /notes/[noteId]` | Exactly one of `approved: true`, `rejected: true` (optional `rejection_reason`), or `block_resubmission: boolean`; also requires the exact `expected_state` and `expected_updated_at` from the queue. Blocking and unblocking require the live superadmin identity. |
| `PATCH /reports/[reportId]` | `status` to review or dismiss, plus `expected_status` and exact `expected_updated_at` from the queue. A moderator cannot reopen or swap closed statuses. |

Both lists accept `limit` (1–100, default 50) and `offset` (default 0). Mutations use the existing compare-and-set guards, and a stale client or intervening write returns 409. Repeating a block/unblock with the current version is a no-op. A committed mutation emits the matching legacy audit action with native phase and league IDs and expires both tags; these admin routes have no separate wiki-specific rate bucket, like their global counterparts.

### Approved notes on existing entity pages and APIs

Signed-in wiki/species pages and the anonymous move, item and ability detail APIs keep their existing viewer rules. With the storage selector off, or in `legacy` / `frozen_legacy`, they return the legacy unscoped approved notes unchanged and do not read phase tables. The anonymous legacy API responses keep their existing cache header.

In `phase` / `frozen_phase`, the same readers combine retained global, league and standalone-tournament legacy notes with approved native notes for the entity, newest-first up to the same 500-note cap. P6 moves only the tournament-scoped notes whose scope is a league phase, preserving IDs and removing the old live rows. The reader excludes any surviving legacy copy by actual native phase ownership even when there is no approved native counterpart, and never returns two notes for the same moved ID. A tournament-scoped note counts only when its scope is still a real standalone tournament (no season owner and no native phase), so the public reader and the admin queues agree on what is retired. Legacy candidates are paged if the exclusion leaves room under the cap; the defensive scan stops at four pages and logs if it reaches that bound.

Native notes use the public projection with the real `phase_id` and no tournament alias. Retained notes keep their real legacy scope and approval flag. Neither shape includes author or moderator IDs, verdict metadata, blocking metadata, or report data. Native/frozen-native API responses are `no-store`; the cutover and inverse still need to clear or wait out previously cached legacy responses. If an active-generation note read fails, dex data still renders without notes; the failure is logged and the reader never falls back to unscoped legacy.

### Existing Wiki write URLs after cutover

The existing `PATCH/DELETE /api/wiki/notes/[id]` and `POST /api/wiki/notes/[id]/report` accept IDs preserved by P6. Live guards run before ownership reads. The native branch resolves the real phase and league, then applies the same author, admin, superadmin, approval and write-version rules as the scoped services. The global PATCH still accepts the old body: when a verdict omits a state/timestamp, the native service uses the row it just read for that field. Supplied native timestamps must match the queue string exactly. Blocking uses the current-row compare-and-set. In frozen modes, writes to the corresponding phase generation are refused, but retained global, league and standalone notes keep their legacy contracts. Frozen legacy never reads native tables.

A same-ID legacy copy is ignored only when its tournament scope is the verified native phase and there is no competing standalone or different-league owner. Ambiguous ownership returns 409 `wiki_note_owner_conflict`; a retired copy cannot become writable when its native note is missing, and an ownership probe failure is never a fallback. The existing create endpoint recognizes only an explicit `scope_type: 'tournament'` with a non-null `scope_id` as a compatibility input. Native mode requires an actual native phase or retained standalone tournament; it does not create against a missing or ambiguous tournament scope.

Native create returns the same note receipt as the scoped create; native report returns only the report receipt. Neither response can reproduce the legacy full row (its tournament alias, moderator fields or reporter details). The current Wiki form checks success only; standalone/global responses stay unchanged. The same request rate bucket is charged once, and successful native writes audit the real scope and expire the phase and league tags.

### Global moderation panel after cutover

The site-admin lists at `/api/admin/wiki/{notes,reports}` retain their original query and shape in legacy/frozen-legacy. In phase/frozen-phase, they combine the filtered retained and native queues in descending `(created_at, id)` order. A legacy tournament-scoped note, or report on one, contributes only when its scope is still a real standalone tournament with no native phase owner. The merge applies offset after ownership filtering and ordering; it streams chunks of at most 200 rows per store and never returns a partial page on a failed read. If 2,000 candidates in either store are insufficient to prove the requested page, it returns 503 `wiki_queue_scan_limit` instead of guessing. The panel's first 50 rows are unchanged as its requested page. The two stores are not read in a shared transaction, so a refresh is still needed after concurrent changes, as with offset-based queues generally.

Native rows keep their real phase IDs and admin-only note/report fields. The existing note controls use the migrated note-ID bridge; the existing report close controls pass the report's observed status and exact version to `PATCH /api/admin/wiki/reports/[id]` for native rows. Legacy rows keep the status-only close body and guard. Native report IDs resolve through their note and phase; conflicting or retired owners cannot fall back. Phase writes refuse during a freeze. Report closes use the same audit action, and a native close additionally expires its owning phase and league. No new panel controls or admin rate buckets are introduced.

The services reuse `scanWikiNoteContent`, `noteModerationMachine`, `noteModerationState` and `noteReportMachine`. Author edits atomically clear verdicts and requeue; blocked authors cannot resubmit. Site-admin edits retain the state. Only the superadmin may block/unblock, only rejected notes may be blocked, and approval clears the block. Approve/reject requires the state and exact `updated_at` the reviewer saw. Every note edit, verdict, block/unblock and delete compares the phase, id, state fields and exact version; a stale write cannot overwrite intervening text or a block. New versions advance even within the same clock millisecond. A missed write distinguishes a missing row from a changed one.

`phase_wiki_report_submit(p_phase_id uuid, p_note_id uuid, p_reporter_id uuid, p_reason text, p_note_updated_at timestamptz, p_details text DEFAULT NULL, p_report_updated_at timestamptz DEFAULT NULL)` returns `phase_wiki_note_reports`. It is a service-role-only, invoker-rights function with an empty search path. It checks phase mode, locks the phase before the note, verifies approved visibility and the note version, then inserts or reopens the unique `(note_id, reporter_id)` report under a report-version guard. A concurrent submission with the same old version is refused rather than overwriting a newer reason or moderator decision. Closing reports compares both status and version, so a reopened report cannot be closed by a stale reader. Reviewed/dismissed reports cannot be swapped by moderators; repeating the same close is allowed. Unpublishing a note and closing a selected report are separate operations, as in the existing UI; sibling reports remain open. The migration creates no tables or INSERT triggers and needs no trash-inventory expansion.

`phase-public.ts` constructs public notes field by field and rejects pending, rejected, blocked or inconsistent rows. Only the note id, phase id, entity, public author name, content and timestamps are exposed. Moderator ids, reasons, flags, author ids, blocking metadata and reporter identities never enter this shape. The report submission receipt contains only its id, status and timestamps; report queues stay site-admin-only. Native reads page in stable timestamp/id order through `readAllPages`, and the only player embed selects `name`, never a player row.

Focused unit tests cover actor policy, lifecycle parity, stale writes, visibility, allowlists, paging, SQL fencing and RPC conflicts. `src/lib/wiki/__tests__/phase-wiki.local.test.ts` is opt-in through `LOCAL_PHASE_WIKI=1` or the shared local-stack gate. It requires an already prepared **disposable** loopback stack in phase mode and never changes the mode itself. It exercises real concurrent note CAS, report uniqueness/reopening, stale report resolution and ownership/visibility refusal. These cases must actually run in disposable database CI before activation; mocks and textual SQL checks do not prove database behavior. The shared machines register native writers; the provisional RPC type entry still needs exact generated-artifact proof from disposable CI.

## Content Architecture
Wiki content components are **layout-agnostic** — they accept data props and render content without any page-level wrapper. This allows the same component to be used in:
1. SSR wiki pages under `/creator/wiki/*` (wrapped in page container)
2. OBS overlay pages under `/broadcast/wiki/*` (wrapped in OverlayShell)

## Performance
- Wiki pages: `revalidate = 3600` (ISR, 1-hour cache)
- Static @pkmn/dex data doesn't change between deploys
- Community notes fetched on each request (not cached)

The species page and its competitive stats API use a shared aggregate
numerator and the game total of the active store. In phase mode the
all-time total includes phase and standalone games, and a league total
counts its native games only. The team-builder hybrid usage list and detail
also use the native denominator for league scope. No phase reads run with
the mode lookup disabled.

Item frequencies come from a capped SQL count over rosters linked to
completed matches. In phase mode `get_item_usage_for_pokemon_phase_storage`
counts native league rosters, plus standalone tournament rosters for
all-time. The top items keep the full qualifying sets as their denominator.
The legacy RPC is unchanged and still serves standalone scopes. Both RPCs
are service-role-only.

## Dependencies
- [PKMN Module](./pkmn.md) — `getMove()`, `getItem()`, `getAbility()`, `getSpecies()`, `getAllMoves()`, `getAllItems()`, `getAllAbilities()`
- [Supabase Module](./supabase.md) — wiki_notes queries
- [Auth Module](./auth.md) — `requirePlayer()` for note submission, `requireAdmin()` for approval
- [Broadcast Module](./broadcast.md) — OverlayShell for wiki overlays, url-builder registry


## Testing

- **Test Files — `src/lib/wiki/`**: `src/lib/wiki/__tests__/` (7 test files): `index-rows.test.ts`, `moderation.test.ts`, `native-phase-services.test.ts`, `note-moderation-state.test.ts`, `phase-persistence.test.ts`, `phase-services.test.ts`, `phase-wiki.local.test.ts`.

- **Running Tests**: `npx vitest run src/lib/<module>/__tests__` (the suite guards this doc).

## Related Modules
- [Broadcast Module](./broadcast.md) — wiki overlay types in url-builder
- [Creator Hub Module](./creator-hub.md) — parent routing
- [Cast Studio Module](./cast-studio.md) — wiki entries accessible during cast prep
