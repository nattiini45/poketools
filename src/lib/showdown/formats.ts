import 'server-only';

import { createHash } from 'node:crypto';
import {
  showdownFormatName,
  showdownLeagueFormatName,
  toShowdownFormatEntry,
  toShowdownFormatId,
  type PlcFormatKind,
  type ShowdownFormatEntry,
} from '@/lib/pkmn/showdown-challenge';
import { challengeSpeciesLookup } from '@/lib/pkmn/showdown-challenge.server';
import type { ResolvedRules } from '@/lib/ruleset-kit/types';
import { isEvolutionPointBuy } from '@/lib/season/format-utils';
import { toShowdownId } from '@/lib/showdown/assertion';
import { logger } from '@/lib/logger';
import { getPoolEntries } from '@/lib/supabase/queries/draft-pool-entries';
import { getListEntries } from '@/lib/supabase/queries/point-buy-lists';
import {
  listLiveShowdownFormatSources,
  type LiveLeagueFormatSource,
  type LivePinnedRulesetVersion,
  type LiveShowdownFormatSources,
} from '@/lib/supabase/queries/ruleset-definitions';

/**
 * A `config/plc-formats.json` entry: a PS format plus what the server plugin reads: the kind (`format.plcKind`) and
 * the version token (`format.plcVersion`) it records when a battle starts and sends back in the battle webhook.
 */
export interface PlcShowdownFormatEntry extends ShowdownFormatEntry {
  plcKind: PlcFormatKind;
  plcVersion: string;
}

/**
 * The opaque token of the ruleset version a format carries. A league's format keeps its name when its pin changes, so
 * the token is what tells ingest that a battle started under the previous pin (`format_version_stale`). A digest, not
 * the id: the export carries no ids.
 */
export function showdownFormatVersionToken(versionId: string): string {
  return createHash('sha256').update(`plc-format-version:${versionId}`).digest('hex').slice(0, 16);
}

export interface ShowdownFormatsPayload {
  generatedAt: string;
  formats: PlcShowdownFormatEntry[];
}

/** One planned format and what it belongs to. Internal: the export sends only the PS entry. */
export interface PlannedShowdownFormat {
  formatId: string;
  name: string;
  kind: PlcFormatKind;
  version: LivePinnedRulesetVersion;
  league: LiveLeagueFormatSource | null;
}

export interface ShowdownFormatPlan {
  formats: PlannedShowdownFormat[];
  /** Format ids two sources would both claim; neither is exported and ingest answers `format_ambiguous`. */
  collidingIds: Set<string>;
}

const STAGE_STATUS_RANK = { active: 0, upcoming: 1 } as const;

/**
 * The ruleset version a league's two formats carry: the pin of its current live stage (an active stage before an
 * upcoming one, then the lowest `stage_order`), because the stage pin is what a match there is checked against. The
 * season pin counts only when no live stage has a pin. Null when the league pins nothing readable.
 */
export function leagueFormatVersion(
  league: LiveLeagueFormatSource,
  versionsById: ReadonlyMap<string, LivePinnedRulesetVersion>,
): LivePinnedRulesetVersion | null {
  const stages = league.stages
    .filter((stage) => versionsById.has(stage.versionId))
    .sort(
      (a, b) =>
        STAGE_STATUS_RANK[a.status] - STAGE_STATUS_RANK[b.status] ||
        a.stageOrder - b.stageOrder ||
        a.versionId.localeCompare(b.versionId),
    );
  if (stages.length > 0) return versionsById.get(stages[0].versionId) ?? null;
  return league.seasonVersionId ? (versionsById.get(league.seasonVersionId) ?? null) : null;
}

/**
 * Every format the Showdown server gets, by name only: each live league's season format (`[PLC] <league>`) and pool
 * format (`[PLC] <league> Pool`), then one `[PLC] <ruleset> v<n>` per version a live standalone tournament pins. An id
 * claimed twice is dropped on every side, so a battle in it can never be bound to the wrong competition.
 */
export function planShowdownFormats(sources: LiveShowdownFormatSources): ShowdownFormatPlan {
  const versionsById = new Map(sources.versions.map((v) => [v.id, v]));
  const planned: PlannedShowdownFormat[] = [];

  const leagues = [...sources.leagues].sort(
    (a, b) => a.name.localeCompare(b.name) || a.seasonId.localeCompare(b.seasonId),
  );
  for (const league of leagues) {
    const version = leagueFormatVersion(league, versionsById);
    if (!version) continue;
    for (const kind of ['season', 'pool'] as const) {
      const name = showdownLeagueFormatName(league.name, kind);
      if (!name) continue;
      planned.push({ formatId: toShowdownFormatId(name), name, kind, version, league });
    }
  }

  const tournamentVersions = sources.tournamentVersionIds
    .map((id) => versionsById.get(id))
    .filter((v): v is LivePinnedRulesetVersion => v !== undefined)
    .sort((a, b) => a.name_text.localeCompare(b.name_text) || a.version_no - b.version_no || a.id.localeCompare(b.id));
  for (const version of tournamentVersions) {
    const name = showdownFormatName(version.name_text, version.version_no);
    planned.push({ formatId: toShowdownFormatId(name), name, kind: 'ruleset', version, league: null });
  }

  const counts = new Map<string, number>();
  for (const p of planned) counts.set(p.formatId, (counts.get(p.formatId) ?? 0) + 1);
  const collidingIds = new Set([...counts].filter(([, n]) => n > 1).map(([id]) => id));
  return { formats: planned.filter((p) => !collidingIds.has(p.formatId)), collidingIds };
}

export type ResolvedShowdownFormat =
  | { kind: 'season'; seasonId: string; versionId: string }
  | { kind: 'pool'; seasonId: string }
  | { kind: 'ruleset'; versionId: string }
  | { kind: 'ambiguous' }
  | { kind: 'unknown' };

/** What a battle's format id stands for, from the same plan the export sends. */
export function resolveShowdownFormat(formatId: string, sources: LiveShowdownFormatSources): ResolvedShowdownFormat {
  const id = toShowdownId(formatId);
  const plan = planShowdownFormats(sources);
  if (plan.collidingIds.has(id)) return { kind: 'ambiguous' };
  const hit = plan.formats.find((p) => p.formatId === id);
  if (!hit) return { kind: 'unknown' };
  if (hit.kind === 'pool') return { kind: 'pool', seasonId: hit.league!.seasonId };
  if (hit.kind === 'season') return { kind: 'season', seasonId: hit.league!.seasonId, versionId: hit.version.id };
  return { kind: 'ruleset', versionId: hit.version.id };
}

/**
 * The ruleset with its Pokémon list narrowed to a league pool: an allowlist of the pool's species that the ruleset
 * itself allows. A league without a pool (no point-buy list, no draft pool entries) keeps the ruleset unchanged.
 */
export function narrowRulesToPool(resolved: ResolvedRules, poolIds: readonly string[]): ResolvedRules {
  if (poolIds.length === 0) return resolved;
  const listed = new Set(resolved.pokemon.ids);
  const allowed = resolved.pokemon.mode === 'allow' ? (id: string) => listed.has(id) : (id: string) => !listed.has(id);
  const ids = [...new Set(poolIds.map(toShowdownId).filter((id) => id !== ''))].filter(allowed).sort();
  return { ...resolved, pokemon: { mode: 'allow', ids }, added_pokemon: [] };
}

/**
 * Turn the plan into PS `config/plc-formats.json` entries. A league's season and pool formats carry the same envelope:
 * its ruleset narrowed to its pool (`poolIdsBySeason`). Ownership, items and kit rules stay in PokéTools. The entries
 * carry public names only (league names are public on PokéTools): no ids, no player data.
 */
export function buildShowdownFormatsExport(
  sources: LiveShowdownFormatSources,
  poolIdsBySeason: ReadonlyMap<string, readonly string[]> = new Map(),
  now: Date = new Date(),
): ShowdownFormatsPayload {
  const plan = planShowdownFormats(sources);
  if (plan.collidingIds.size > 0) {
    logger.warn('showdown/formats', 'format names collide; those formats are left out', {
      formatIds: [...plan.collidingIds],
    });
  }
  const formats = plan.formats.map((p): PlcShowdownFormatEntry => {
    const rules = p.league ? narrowRulesToPool(p.version.resolved, poolIdsBySeason.get(p.league.seasonId) ?? []) : p.version.resolved;
    return {
      ...toShowdownFormatEntry(p.name, rules, challengeSpeciesLookup(rules.gen)),
      plcKind: p.kind,
      plcVersion: showdownFormatVersionToken(p.version.id),
    };
  });
  return { generatedAt: now.toISOString(), formats };
}

/** The species of a league pool: every stage of a point-buy list's lines, else a draft league's pool entries. */
async function readLeaguePoolIds(league: LiveLeagueFormatSource): Promise<string[]> {
  if (isEvolutionPointBuy(league.formatType)) {
    if (!league.pointBuyListId) return [];
    const entries = await getListEntries(league.pointBuyListId);
    return entries.flatMap((entry) =>
      [
        entry.species_ids?.base || entry.base_pokemon,
        entry.species_ids?.stage2 || entry.stage2_pokemon,
        entry.species_ids?.stage3 || entry.stage3_pokemon,
      ].filter((id): id is string => Boolean(id)),
    );
  }
  if (league.formatType === 'draft') {
    return (await getPoolEntries(league.seasonId)).map((entry) => entry.pokemon_name);
  }
  return [];
}

/** Read the live sources and every exported league's pool, then build the export. */
export async function loadShowdownFormatsExport(now: Date = new Date()): Promise<ShowdownFormatsPayload> {
  const sources = await listLiveShowdownFormatSources();
  const plan = planShowdownFormats(sources);
  const leagues = new Map<string, LiveLeagueFormatSource>();
  for (const p of plan.formats) if (p.league) leagues.set(p.league.seasonId, p.league);
  const pools = await Promise.all(
    [...leagues.values()].map(async (league) => [league.seasonId, await readLeaguePoolIds(league)] as const),
  );
  return buildShowdownFormatsExport(sources, new Map(pools), now);
}
