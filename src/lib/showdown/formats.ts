import 'server-only';

import {
  showdownFormatName,
  toShowdownFormatEntry,
  toShowdownFormatId,
  type ShowdownFormatEntry,
} from '@/lib/pkmn/showdown-challenge';
import { challengeSpeciesLookup } from '@/lib/pkmn/showdown-challenge.server';
import type { ResolvedRules } from '@/lib/ruleset-kit/types';

export interface PinnedRulesetVersionForExport {
  id: string;
  version_no: number;
  name_text: string;
  resolved: ResolvedRules;
}

export interface ShowdownFormatsPayload {
  generatedAt: string;
  formats: ShowdownFormatEntry[];
}

/**
 * Turn pinned published ruleset versions into PS `config/plc-formats.json` entries.
 * Output contains ONLY Showdown format definitions — never league/tournament names,
 * competition IDs, version UUIDs, or player data.
 */
export function buildShowdownFormatsExport(
  versions: readonly PinnedRulesetVersionForExport[],
  now: Date = new Date(),
): ShowdownFormatsPayload {
  const sorted = [...versions].sort((a, b) => {
    const byName = a.name_text.localeCompare(b.name_text);
    if (byName !== 0) return byName;
    if (a.version_no !== b.version_no) return a.version_no - b.version_no;
    return a.id.localeCompare(b.id);
  });

  const seenIds = new Set<string>();
  const formats: ShowdownFormatEntry[] = [];

  for (const version of sorted) {
    const name = showdownFormatName(version.name_text, version.version_no);
    const formatId = toShowdownFormatId(name);
    if (!formatId || seenIds.has(formatId)) continue;
    seenIds.add(formatId);
    formats.push(toShowdownFormatEntry(name, version.resolved, challengeSpeciesLookup(version.resolved.gen)));
  }

  return {
    generatedAt: now.toISOString(),
    formats,
  };
}
