/**
 * Namespace `league-admin/season-page` (owner DF7b, i18n-core §1.4 / draft-frontend §7.4):
 * the admin league page `src/app/admin/leagues/[id]/page.tsx` and its content-language control.
 *
 * Token names come from `glossary.token.*`, format and status labels from `enums`.
 * The league's own copy (`typeCores.subtitle`) comes from the active format pack (design spec §E.1).
 */
import { formatPack } from '@/lib/format-pack';

const P = formatPack.messages.en.leagueAdminSeasonPage;

export default {
  /** An admin of another league opened this one's admin page. */
  forbidden: 'Only admins of this league can open its admin page.',
  header: {
    /** `{format}` = enums `formatType`. */
    subtitle: '{format}',
    /** `{ruleset}` = the ruleset's own name. */
    subtitleWithRuleset: '{format} · {ruleset}',
    archived: '{subtitle} · Archived',
    testBadge: 'Test',
  },
  /**
   * The workspace header's one primary action (`src/lib/league-admin/primary-action.ts`). `activate` writes the
   * status; the others link to the tab where the step is done.
   */
  action: {
    activate: 'Activate league',
    attachFormat: 'Attach a format',
    addParticipants: 'Add participants',
    addPhase: 'Add a phase',
    manageRounds: 'Manage rounds',
    reviewChecks: 'Review checks',
    publicPage: 'Open public page',
  },
  /** The tab strip (`src/lib/league-admin/tabs.ts`); each tab is a link (`?tab=`). */
  tabs: {
    /** The tab strip's `<nav>` landmark name. */
    label: 'League admin sections',
    overview: 'Overview',
    participants: 'Participants',
    draft: 'Draft',
    /** The league's phases (there is no league-scoped match list). Old `?tab=schedule` links still open it. */
    phases: 'Phases',
    /**
     * The Format Studio view of the league (generated outline, rules text, diagnostics) and, for the formats that
     * have them, the rules editors. Old `?tab=rules` links open it at the rules editors.
     */
    format: 'Format and rules',
    /** The running format of a custom league: checks inbox, adjustments, player actions, relations, challenges. */
    live: 'Live format',
    /** Ends with the danger zone; old `?tab=danger` links open it there. */
    settings: 'Settings',
    /** Native confirm before a tab switch while the open tab holds unsaved input (forms marked `data-unsaved`). */
    unsavedConfirm: 'This tab has unsaved changes. Switch tabs and lose them?',
  },
  overview: {
    title: 'At a glance',
    /** The league type (classic singles, doubles, draft, point buy); the battle format is its own fact. */
    format: 'League type',
    battleFormat: 'Battle format',
    battleFormatSingles: 'Singles',
    battleFormatDoubles: 'Doubles',
    ruleset: 'Ruleset',
    noRuleset: 'None',
    participants: 'Participants',
    /** Accessible name of the link on the participants count. */
    openParticipants: 'Open the participants',
    phases: 'Phases',
    /** Accessible name of the link on the phases count. */
    openPhases: 'Open the phases',
    status: 'Status',
    /** The league's content language (Discord, social posts, stored reports); the value is the language's own name. */
    language: 'Content language',
    dates: 'Dates',
    noDates: 'Not set',
    /** `{start}` / `{end}` = calendar dates. */
    dateRange: '{start} – {end}',
    startOnly: 'From {start}',
    endOnly: 'Until {end}',
    /** Link beside the dates fact: opens the Settings tab, where the dates are edited. */
    editDates: 'Edit dates',
    publicPage: 'Open the public league page',
    /** What the league needs from its admin, decided from the league row (`src/lib/league-admin/attention.ts`). */
    attention: {
      title: 'Needs attention',
      none: 'Nothing needs you here right now.',
      items: {
        archived: 'This league is archived. It is hidden from the active lists.',
        noParticipants: 'The league has no participants yet.',
        noPhases: 'The league has no phase yet, so no round can be generated.',
        noRuleset: 'No battle ruleset is set for the league.',
        noStartDate: 'The league has no start date.',
      },
      actions: {
        archived: 'Open the danger zone',
        noParticipants: 'Add participants',
        noPhases: 'Add a phase',
        noRuleset: 'Choose a ruleset',
        noStartDate: 'Set the dates',
      },
    },
  },
  danger: {
    title: 'Danger zone',
    archiveTitle: 'Archive',
    archiveHint:
      'An archived league leaves the active lists and moves to the archive. Its matches, standings and history stay; you can unarchive it at any time.',
    deleteTitle: 'Delete league',
    /**
     * The delete hint follows the league trash inventory (`src/lib/league-admin/season-delete.ts`, checked against the
     * migrations). `{days}` = LEAGUE_TRASH_RETENTION_DAYS.
     */
    deleteIntro:
      'Moves the league to the trash. The superadmin can restore it for {days} days; after that it is removed for good. The trash keeps a full copy of:',
    /** The folded inventory of what the trash copy holds; `{count}` = the number of groups. */
    deletesSummary: 'Show the list ({count} groups)',
    deletes: {
      participants: 'its participants',
      groups: 'its league groups and their members',
      rules: 'its format rules, evolution tiers, tier limits and draft pool list',
      phases: 'its phases with their groups, rounds and reports',
      matches: 'every match with its games, battle stats, analyses, proposals and highlights',
      draft: 'its draft pools with participants, slots, picks and replay events',
      teams: 'its teams',
      evolution: 'every evolution record: the drafted lines, their progress and evolution events',
      tokens: 'every token grant, Draft Kill Token purchase and Comeback Token spend',
      redraft: 'every Redraft slot, submission, history entry and trade request',
      storylines: 'its storylines',
      connections: 'its league admins, Discord webhooks, social integrations and wiki notes',
    },
    deleteDerived:
      'Statistics, ratings and win streaks that counted its matches are recalculated without it, and again when it is restored.',
    deleteUnlinked:
      "Cast sessions, agent suggestions, Showdown battles and teams outside the league that point into it, including teams in another league's phases, are kept without the link. A restore links them again. Win streaks whose last match was one of its matches lose that link for good and are recalculated.",
    deleteKept: 'The audit log, the draft action log and the site-wide statistics rebuild lock are kept.',
    deleteFinal:
      'Running drafts are paused when the league is deleted and come back paused after a restore. While the league is in the trash, its players, rulesets and point-buy lists cannot be deleted.',
    deleteSiteAdminOnly: 'Only site admins can delete a league.',
  },
  description: {
    title: 'Description',
    subtitle: 'Visible to Professor Linden for match analysis context.',
  },
  settings: {
    details: {
      title: 'League details',
      subtitle:
        'Name, league type, battle ruleset and season dates. The description is on the Overview tab; theme and language are below.',
    },
  },
  theme: {
    title: '3D World Theme',
    subtitle: 'Pin the league’s 3D world theme, or leave it on Auto to follow the format default.',
  },
  language: {
    title: 'Content Language',
    subtitle:
      'The language of Discord posts, stored AI reports and stream overlays for this league. Visitors always see the site in their own language.',
    saving: 'Saving…',
    saved: 'Content language saved.',
    saveFailed: 'Failed to update the content language',
  },
  testLeague: {
    title: 'Test League',
    subtitle: 'Site admins only. Marks a league for testing: listed with a test badge, kept out of ratings and all-time stats.',
  },
  participants: {
    title: 'Participants',
  },
  typeCores: {
    title: 'Type Cores (Core Liga)',
    ...P.typeCores,
  },
  evolutionTiers: {
    title: 'Evolution Tiers',
    subtitle: 'Define which Pokémon are available for drafting and how much evolution progress each stage needs.',
  },
  draftPool: {
    title: 'Draft Pool Pokémon',
    subtitle: 'Add Pokémon to the draft pool. These are the Pokémon players can pick during the draft.',
  },
  draftSettings: {
    title: 'Draft Settings',
    subtitle: 'Configure draft slot limits per tier. The draft itself is created on the Draft tab.',
  },
  pointBuyList: {
    title: 'Point-Buy List',
    subtitle:
      'Bind a versioned point-buy list to this season. The list defines all available evolution lines and their prices.',
  },
  formatRules: {
    title: 'Format Rules',
    /** `{token}` = glossary `token.draftKill`. */
    subtitle:
      'Edit the draft budget, picks, {token} limits, bans and the stored tiebreaker order. Tera rules come from the format pack and cannot be edited here.',
  },
  draftRoom: {
    title: 'Draft Room',
    subtitle: 'Manage the live draft session.',
    /** `{type}` = the pool's order and pricing (`draft/legacy/board` `poolFormat.label`), `{status}` = enums `draftPoolStatus`. */
    poolActive: 'Draft pool active: {type} ({status}). Open the <link>Draft Room</link> to manage picks.',
    /** EPB: the draft control panel (`/admin/leagues/[id]/draft`). */
    openPanel: 'Open the draft control panel',
    openPanelHint: 'Start, pause and correct the draft, run the Redraft and read the audit trail.',
    /** EPB: what `draft_create_pool` sets up when the admin creates the Initial draft (the form only sends the mode and its pick time). */
    epbCreate: {
      intro: 'Creating the Draft Room sets up this draft:',
      /** Same term as the draft control panel's `config.order` (draft/admin), where it is edited. */
      orderLabel: 'Draft order',
      order: 'The opening order is drawn at random, then snake: round 2 runs in reverse. From round 3 on, the order is drawn again every two rounds; an odd last round runs forward.',
      seatsLabel: 'Seats',
      seats: 'One per participant.',
      pricesLabel: 'Prices',
      prices: 'From the bound point-buy list.',
      budgetLabel: 'Budget',
      /** `{budget}` = format rules `draft_budget`. */
      budget: '{budget} points per player (format rules).',
      /** The season has no format rules row: `draft_create_pool` uses its fallback. */
      budgetDefault: '{budget} points per player (default).',
      rosterLabel: 'Roster size',
      /** `{count}` = format rules `draft_picks`. */
      roster: { one: '{count} pick per player (format rules).', other: '{count} picks per player (format rules).' },
      rosterDefault: { one: '{count} pick per player (default).', other: '{count} picks per player (default).' },
      modeLabel: 'Mode',
      /** `{count}` = the default pick time in minutes. */
      mode: { one: 'Live draft, {count} minute per pick.', other: 'Live draft, {count} minutes per pick.' },
      /** `{count}` = the slow draft's first pick time in hours (the time shortens after each missed pick). */
      modeSlow: {
        one: 'Slow draft, {count} hour per pick at first; every missed pick shortens it.',
        other: 'Slow draft, {count} hours per pick at first; every missed pick shortens it.',
      },
      /** Label of the live / slow select; the options are the glossary terms. */
      modeChoiceLabel: 'Draft mode',
      editHint:
        'Until the draft starts, you can change the draft order, budget, roster size, mode and timers in the draft control panel; there you can also roll the order again. The seats are copied from the trainers (of the group, in a league with groups) when you create the draft; to change the groups afterwards, delete the draft that has not started and create it again.',
      create: 'Create Draft Room',
      createFailed: 'Failed to create the Draft Room',
    },
    /** `<link>` = the rules editors of the Format and rules tab, where the point-buy list is bound. */
    bindListFirst:
      'Bind a point-buy list on the <link>Format and rules</link> tab first. It defines the evolution lines available in the draft.',
    /** EPB: the season has no participants, so the draft would have no seats. `<link>` = the Participants tab. */
    addParticipantsFirst: 'Add participants on the <link>Participants</link> tab first. Each one gets a seat in the draft.',
    /**
     * EPB: fewer participants than a draft needs to start, or more than it seats
     * (`DRAFT_CONFIG_LIMITS.participant_order`, kept equal to the SQL limits by `seat-limits-sql.test.ts`).
     */
    tooFewParticipants: 'A draft needs at least {min} participants, and this league has {count}. Add more on the <link>Participants</link> tab first.',
    tooManyParticipants: 'A draft has room for at most {max} participants, and this league has {count}. Remove some on the <link>Participants</link> tab first.',
  },
  dataImport: {
    title: 'Data Import',
    subtitle:
      'Import the point-buy list and team roles from the authoritative xlsx workbooks (dry-run preview supported).',
  },
  tokens: {
    title: 'Tokens',
    /** `{draftKill}`, `{comeback}`, `{cosmo}` = glossary `token.*`. */
    subtitle: 'Balances per player: {draftKill}, {comeback} and {cosmo}. Players buy and spend tokens themselves.',
  },
  evolutionPoints: {
    title: 'Evolution Points',
    subtitle: 'Table tiebreaker: at most 1 per trainer per matchday when any of their lines evolves.',
  },
  redraft: {
    title: 'Redraft',
    subtitle: 'The between-legs Redraft (secret drop) runs in the draft control panel.',
    openPanel: 'Open the Redraft in the draft control panel',
  },
  phases: {
    title: 'Phases',
  },
  leagueAdmins: {
    title: 'League Admins',
    subtitle: 'League admins can manage all stages within this league.',
  },
} as const;
