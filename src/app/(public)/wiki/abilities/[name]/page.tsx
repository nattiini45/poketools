import type { Metadata } from 'next';
import { abilityMetadata } from '@/lib/seo/wiki-metadata';
import { notFound } from 'next/navigation';
import { getSession } from '@/lib/auth/helpers';
import { getApprovedEntityNotes } from '@/lib/supabase/queries/wiki-entity-notes';
import { getWikiAbilityDetail } from '@/lib/wiki/index-rows.server';
import { localizeWikiEntry } from '@/lib/wiki/localize-entry.server';
import { getDataLocale, getLocale, getT } from '@/i18n/server';
import { wikiMessages } from '@/i18n/messages/wiki';
import WikiAbilityContent from '@/components/wiki/WikiAbilityContent';
import WikiNotesSection from '@/components/wiki/WikiNotesSection';
import { WikiBackLink } from '@/components/wiki/WikiParts';
import { decodeRouteParam } from '@/lib/utils/route-param';

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }): Promise<Metadata> {
  const { name } = await params;
  return abilityMetadata(decodeRouteParam(name));
}

export default async function WikiAbilityPage({
  params,
}: {
  params: Promise<{ name: string }>;
}) {
  const { name } = await params;
  const decodedName = decodeRouteParam(name);
  // Locale-neutral entry from the bounded module memo; translated below, after the lookup.
  const ability = getWikiAbilityDetail(decodedName);

  if (!ability) {
    notFound();
  }

  const [t, locale, dataLocale, session] = await Promise.all([
    getT(wikiMessages),
    getLocale(),
    getDataLocale(),
    getSession(),
  ]);
  const { entry, descFallback } = localizeWikiEntry('ability', ability, locale);
  const notes = session
    ? await getApprovedEntityNotes('ability', ability.name).then(({ notes }) => notes)
    : [];

  return (
    <div className="flex flex-col gap-6">
      <WikiBackLink href="/wiki/abilities" label={t('back.abilities')} />

      <WikiAbilityContent ability={entry} locale={locale} dataLocale={dataLocale} descFallback={descFallback} />

      <WikiNotesSection
        entityType="ability"
        entityName={ability.name}
        notes={notes}
        unauthenticated={!session}
      />
    </div>
  );
}
