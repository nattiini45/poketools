import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ExternalLink, Code2, AlertTriangle } from 'lucide-react';
import { getLiveSessionPlayer } from '@/lib/auth/helpers';
import { getShowdownPublicUrl } from '@/lib/showdown/public-url';
import { getT } from '@/i18n/server';
import { showdownMessages } from '@/i18n/messages/showdown';
import { NOINDEX } from '@/lib/seo/robots';

const SHOWDOWN_CLIENT_SOURCE_URL = 'https://github.com/nattiini45/pokemon-showdown-client';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT(showdownMessages);
  return {
    title: t('title'),
    robots: NOINDEX,
  };
}

export default async function ShowdownPage() {
  const showdownUrl = getShowdownPublicUrl();
  if (!showdownUrl) notFound();

  const [t, player] = await Promise.all([getT(showdownMessages), getLiveSessionPlayer()]);
  const linkedUsername = player?.psUsername?.trim() || '';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-foreground">{t('heading')}</h1>
            {linkedUsername && (
              <span className="inline-flex items-center rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
                {t('linkedAs', { username: linkedUsername })}
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={showdownUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-muted"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('openInNewTab')}</span>
          </a>
          <a
            href={SHOWDOWN_CLIENT_SOURCE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-muted hover:text-foreground"
          >
            <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t('sourceLink')}</span>
          </a>
        </div>
      </div>

      {!linkedUsername && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" aria-hidden="true" />
            <div>
              <p className="font-semibold text-foreground">{t('missingUsernameTitle')}</p>
              <p className="text-muted-foreground">{t('missingUsernameBody')}</p>
            </div>
          </div>
          <Link
            href="/dashboard/settings"
            className="inline-flex items-center rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            {t('missingUsernameAction')}
          </Link>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-sm">
        <iframe
          src={showdownUrl}
          title={t('iframeTitle')}
          className="block h-[calc(100dvh-13.5rem)] min-h-[560px] w-full border-0"
          allow="clipboard-read; clipboard-write"
        />
      </div>
    </div>
  );
}
