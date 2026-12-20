import { IntlScope } from '@/components/auth/scope';
import { MeetingsHome } from '@/components/live/meetings-home';
import type { MeetingInfo } from '@/components/live/meeting';
import { PageHeader } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { pageContext } from '@/lib/page';

export default async function MeetingsPage() {
  const { t, locale, me } = await pageContext();
  const [meetings, recordings] = await Promise.all([api<MeetingInfo[]>('/meetings'), api<{ available: boolean }>('/recordings')]);
  const teaches = me.roles.includes('university') || me.roles.includes('educator');
  return (
    <>
      <PageHeader title={t('live.meet.title')} description={t('live.meet.body')} />
      <IntlScope ns={['live']}><MeetingsHome meetings={meetings} locale={locale} canRecord={recordings.available} recordDefault={teaches} /></IntlScope>
    </>
  );
}
