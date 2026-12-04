import SiteAdminGuard from '@/components/shared/SiteAdminGuard';
import PageContainer from '@/components/ui/PageContainer';
import { notFound } from 'next/navigation';
import ShowdownBattlesInbox from './ShowdownBattlesInbox';
import { isShowdownEnabled } from '@/lib/showdown/public-url';
import { getT } from '@/i18n/server';
import { showdownMessages } from '@/i18n/messages/showdown';

export const dynamic = 'force-dynamic';

export default async function AdminShowdownPage() {
  if (!isShowdownEnabled()) notFound();
  const t = await getT(showdownMessages);
  return (
    <SiteAdminGuard>
      <PageContainer
        title={t('admin.title')}
        icon="vs-seeker"
        subtitle={t('admin.subtitle')}
        maxWidth="xl"
      >
        <ShowdownBattlesInbox />
      </PageContainer>
    </SiteAdminGuard>
  );
}
