'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { LocalTime } from '@/i18n/LocalTime';
import { useT } from '@/i18n/client';
import { useApiErrorText } from '@/i18n/use-api-error';
import type { ApiErrorLike } from '@/i18n/api-errors';
import { errorsShowdown } from '@/i18n/messages/errors/showdown';
import { showdownMessages } from '@/i18n/messages/showdown';
import {
  showdownBattleMachine,
  type ShowdownBattleStatus,
} from '@/lib/showdown/battle-state';
import type { Json } from '@/types/database';

type FilterTab =
  | 'unresolved'
  | 'all'
  | 'recorded'
  | 'unmatched'
  | 'ambiguous'
  | 'roster_violation'
  | 'failed';

const FILTER_TABS: readonly FilterTab[] = [
  'unresolved',
  'all',
  'recorded',
  'unmatched',
  'ambiguous',
  'roster_violation',
  'failed',
];

interface BattleSummaryRow {
  battle_id: string;
  format_id: string;
  p1_userid: string;
  p2_userid: string;
  winner_userid: string | null;
  ended_at: string;
  received_at: string;
  updated_at: string;
  status: ShowdownBattleStatus;
  match_id: string | null;
  game_id: string | null;
  phase_match_id: string | null;
  phase_game_id: string | null;
  error_code: string | null;
  error_detail: string | null;
  payload_meta: Json;
}

interface CandidateHint {
  kind: string;
  matchId: string;
}

function extractCandidateHints(meta: Json): CandidateHint[] {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return [];
  const obj = meta as Record<string, Json>;
  const out: CandidateHint[] = [];

  const list = obj.candidateMatches;
  if (Array.isArray(list)) {
    for (const item of list) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const rec = item as Record<string, Json>;
        if (typeof rec.matchId === 'string') {
          out.push({ kind: typeof rec.kind === 'string' ? rec.kind : 'match', matchId: rec.matchId });
        }
      }
    }
  }

  const single = obj.candidateMatch;
  if (single && typeof single === 'object' && !Array.isArray(single)) {
    const rec = single as Record<string, Json>;
    if (typeof rec.matchId === 'string' && !out.some((h) => h.matchId === rec.matchId)) {
      out.push({ kind: typeof rec.kind === 'string' ? rec.kind : 'match', matchId: rec.matchId });
    }
  }

  return out;
}

const STATUS_BADGE_CLASSES: Record<ShowdownBattleStatus, string> = {
  received: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  recorded: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  unmatched: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  ambiguous: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
  roster_violation: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  failed: 'bg-red-500/15 text-red-300 border-red-500/30',
};

export default function ShowdownBattlesInbox() {
  const t = useT(showdownMessages);
  const errorText = useApiErrorText(errorsShowdown);

  const [filter, setFilter] = useState<FilterTab>('unresolved');
  const [rows, setRows] = useState<BattleSummaryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<ApiErrorLike | null>(null);
  const [notice, setNotice] = useState<
    { kind: 'retry'; status: ShowdownBattleStatus } | { kind: 'assign' } | null
  >(null);

  const [busyBattleId, setBusyBattleId] = useState<string | null>(null);
  const [assignBattleId, setAssignBattleId] = useState<string | null>(null);
  const [assignMatchId, setAssignMatchId] = useState('');
  const [overrideRoster, setOverrideRoster] = useState(false);

  const loadBattles = useCallback(async (activeFilter: FilterTab) => {
    setLoading(true);
    setApiError(null);
    try {
      const res = await fetch(`/api/admin/showdown/battles?status=${encodeURIComponent(activeFilter)}&limit=50`);
      const json = (await res.json()) as {
        success: boolean;
        data?: { rows: BattleSummaryRow[]; total: number };
        error?: string;
        code?: string;
      };
      if (!res.ok || !json.success || !json.data) {
        setApiError({ error: json.error ?? t('admin.loadFailed'), code: json.code });
        setRows([]);
        setTotal(0);
        return;
      }
      setRows(json.data.rows);
      setTotal(json.data.total);
    } catch {
      setApiError({ code: 'network_error' });
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadBattles(filter);
  }, [filter, loadBattles]);

  async function handleRetry(battleId: string) {
    setBusyBattleId(battleId);
    setApiError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/showdown/battles/${encodeURIComponent(battleId)}/retry`, {
        method: 'POST',
      });
      const json = (await res.json()) as {
        success: boolean;
        data?: { status: ShowdownBattleStatus };
        error?: string;
        code?: string;
      };
      if (!res.ok || !json.success || !json.data) {
        setApiError({ error: json.error, code: json.code });
        return;
      }
      setNotice({ kind: 'retry', status: json.data.status });
      await loadBattles(filter);
    } catch {
      setApiError({ code: 'network_error' });
    } finally {
      setBusyBattleId(null);
    }
  }

  async function handleAssignSubmit(battleId: string) {
    setBusyBattleId(battleId);
    setApiError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/admin/showdown/battles/${encodeURIComponent(battleId)}/assign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchId: assignMatchId.trim(),
          overrideRoster,
        }),
      });
      const json = (await res.json()) as {
        success: boolean;
        error?: string;
        code?: string;
      };
      if (!res.ok || !json.success) {
        setApiError({ error: json.error, code: json.code });
        return;
      }
      setAssignBattleId(null);
      setAssignMatchId('');
      setOverrideRoster(false);
      setNotice({ kind: 'assign' });
      await loadBattles(filter);
    } catch {
      setApiError({ code: 'network_error' });
    } finally {
      setBusyBattleId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {FILTER_TABS.map((tab) => {
            const active = filter === tab;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setFilter(tab)}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-accent/60 bg-accent/15 text-foreground'
                    : 'border-border/60 bg-surface-elevated text-muted-foreground hover:text-foreground'
                }`}
              >
                {t(`admin.filters.${tab}`)}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted-foreground">
            {t('admin.count', { count: total })}
          </span>
          <button
            type="button"
            onClick={() => void loadBattles(filter)}
            className="rounded-md border border-border/70 bg-surface-elevated px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface"
          >
            {t('admin.refresh')}
          </button>
        </div>
      </div>

      {apiError && (
        <div role="alert" className="rounded-md border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {errorText(apiError) ?? t('admin.loadFailed')}
        </div>
      )}

      {notice && (
        <div role="status" className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {notice.kind === 'retry'
            ? t('admin.retrySuccess', { status: t(`admin.statuses.${notice.status}`) })
            : t('admin.assignSuccess')}
        </div>
      )}

      {loading ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t('admin.loading')}</p>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-border/60 bg-surface-elevated px-6 py-10 text-center text-sm text-muted-foreground">
          {t('admin.empty')}
        </p>
      ) : (
        <div className="space-y-3">
          {rows.map((row) => {
            const adminTransitions = showdownBattleMachine.transitionsFrom(row.status, 'admin');
            const canRetry = adminTransitions.some((tr) => tr.event === 'retry');
            const canAssign = adminTransitions.some((tr) => tr.event === 'assign');
            const linkedMatchId = row.match_id ?? row.phase_match_id;
            const hints = extractCandidateHints(row.payload_meta);
            const isAssigning = assignBattleId === row.battle_id;
            const isBusy = busyBattleId === row.battle_id;

            return (
              <div
                key={row.battle_id}
                className="rounded-lg border border-border/70 bg-surface-elevated p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="text-xs font-mono text-foreground">{row.battle_id}</code>
                      <span
                        className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE_CLASSES[row.status]}`}
                      >
                        {t(`admin.statuses.${row.status}`)}
                      </span>
                      <code className="text-xs font-mono text-muted-foreground">{row.format_id}</code>
                    </div>
                    <p className="text-sm text-foreground">
                      <span className="font-medium">{t('admin.matchup', { p1: row.p1_userid, p2: row.p2_userid })}</span>
                      {row.winner_userid && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          ({t('admin.winnerLabel', { winner: row.winner_userid })})
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <LocalTime value={row.ended_at} preset="dateTimeYear" />
                    </p>
                    {row.error_detail && (
                      <p className="text-xs text-amber-300">
                        {row.error_code ? `${row.error_code}: ` : ''}
                        {row.error_detail}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {linkedMatchId && (
                      <Link
                        href={`/admin/matches/${linkedMatchId}`}
                        className="rounded-md border border-border/70 bg-surface px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-elevated"
                      >
                        {t('admin.openMatch')}
                      </Link>
                    )}
                    {canRetry && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleRetry(row.battle_id)}
                        className="rounded-md border border-border/70 bg-surface px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-elevated disabled:opacity-50"
                      >
                        {isBusy ? t('admin.retrying') : t('admin.retry')}
                      </button>
                    )}
                    {canAssign && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          if (isAssigning) {
                            setAssignBattleId(null);
                          } else {
                            setAssignBattleId(row.battle_id);
                            setAssignMatchId(hints[0]?.matchId ?? '');
                            setOverrideRoster(row.status === 'roster_violation');
                          }
                        }}
                        className="rounded-md border border-accent/60 bg-accent/15 px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent/25 disabled:opacity-50"
                      >
                        {isAssigning ? t('admin.assignCancel') : t('admin.assign')}
                      </button>
                    )}
                  </div>
                </div>

                {isAssigning && canAssign && (
                  <div className="rounded-md border border-border/60 bg-surface p-3 space-y-2.5">
                    {hints.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-muted-foreground">{t('admin.candidateMatches')}</span>
                        {hints.map((h) => (
                          <button
                            key={h.matchId}
                            type="button"
                            onClick={() => setAssignMatchId(h.matchId)}
                            className="rounded border border-border/70 px-2 py-0.5 font-mono text-[11px] hover:border-accent"
                          >
                            {h.matchId}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="flex-1 min-w-[240px] space-y-1 text-xs">
                        <span className="block text-muted-foreground">{t('admin.assignMatchLabel')}</span>
                        <input
                          type="text"
                          value={assignMatchId}
                          onChange={(e) => setAssignMatchId(e.target.value)}
                          placeholder={t('admin.assignMatchPlaceholder')}
                          className="w-full rounded-md border border-border bg-background px-2.5 py-1.5 font-mono text-xs text-foreground"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={overrideRoster}
                          onChange={(e) => setOverrideRoster(e.target.checked)}
                        />
                        {t('admin.overrideRoster')}
                      </label>
                      <button
                        type="button"
                        disabled={isBusy || assignMatchId.trim().length === 0}
                        onClick={() => void handleAssignSubmit(row.battle_id)}
                        className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground disabled:opacity-50"
                      >
                        {isBusy ? t('admin.assigning') : t('admin.assign')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
