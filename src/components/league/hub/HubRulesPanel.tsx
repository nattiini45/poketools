import RulesetDetail, { type RulesetDetailLabels } from '@/components/ruleset/RulesetDetail';
import CoreLigaParticipants from '@/components/league/CoreLigaParticipants';
import { HUB_INSET as PANEL_INSET, HUB_SUBHEADING } from './hub-style';
import type { LeagueHubCopy } from '@/lib/league-hub/copy';
import type { CoreTriple } from '@/types/season';
import type { ReactNode } from 'react';
import type { Ruleset } from '@/types/ruleset';
import { HubNotice } from './HubBits';

interface HubRulesPanelProps {
  description: string | null;
  ruleset: Ruleset | null;
  /** Core Liga assignments; only formats with type cores pass them. */
  coreParticipants?: { id: string; name: string; coreTypes: CoreTriple | null }[];
  /** The format's own rulebook (Evolution Point Buy), rendered under the ruleset. */
  formatRulebook?: ReactNode;
  copy: LeagueHubCopy;
  /** The ruleset detail's words in another language; absent keeps its English. */
  rulesetLabels?: RulesetDetailLabels;
}

/**
 * Rules: the league description, the full ruleset (clauses, bans, additions,
 * custom rules) and the Core Liga type cores where the format assigns them.
 */
export default function HubRulesPanel({
  description,
  ruleset,
  coreParticipants,
  formatRulebook,
  copy,
  rulesetLabels,
}: HubRulesPanelProps) {
  return (
    <div className="space-y-6">
      {description && description.trim().length > 0 && (
        <div className={`${PANEL_INSET} p-4`}>
          <h4 className={HUB_SUBHEADING}>
            {copy.description}
          </h4>
          <p className="mt-2 whitespace-pre-wrap text-sm text-arena-ink">{description}</p>
        </div>
      )}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className={HUB_SUBHEADING}>
            {copy.ruleset}
            {ruleset ? ` · ${ruleset.name}` : ''}
          </h4>
        </div>
        {ruleset ? (
          <RulesetDetail ruleset={ruleset} blockTag="div" labels={rulesetLabels} />
        ) : (
          <HubNotice>{copy.noRuleset}</HubNotice>
        )}
      </div>
      {formatRulebook && (
        <div className="space-y-2" data-hub-format-rules="">
          <h4 className={HUB_SUBHEADING}>{copy.formatRulesLink}</h4>
          {formatRulebook}
        </div>
      )}
      {coreParticipants && <CoreLigaParticipants participants={coreParticipants} heading={copy.coreLiga} />}
    </div>
  );
}
