import SiteAdminGuard from '@/components/shared/SiteAdminGuard';
import PageContainer from '@/components/ui/PageContainer';
import ShowdownBattlesInbox from './ShowdownBattlesInbox';
import { getT } from '@/i18n/server';
import { showdownMessages } from '@/i18n/messages/showdown';

export const dynamic = 'force-dynamic';

export default async function AdminShowdownPage() {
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
