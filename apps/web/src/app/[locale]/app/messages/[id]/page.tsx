import { AppWall, needsApp } from '@/components/apps/app-wall';
import { IntlScope } from '@/components/auth/scope';
import { LiveThread, type DirectMessage } from '@/components/live/thread';
import { Breadcrumbs, PageHeader } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { pageContext } from '@/lib/page';
import { notFound } from 'next/navigation';

type Thread = { id: string; subject: string; messages: DirectMessage[] };

export default async function ThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, { t, me, locale }] = await Promise.all([params, pageContext()]);
  const thread = await api<Thread>(`/conversations/${id}`).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const wall = await needsApp(me);
  return (
    <>
      <Breadcrumbs label={t('common.breadcrumbs')} items={[{ label: t('app.messages.title'), href: '/app/messages' }, { label: thread.subject }]} />
      <PageHeader title={thread.subject} />
      <IntlScope ns={['live', 'app']}>
        {wall && <AppWall next={`/app/messages/${thread.id}`} className="mb-4" />}
        <LiveThread readOnly={wall} id={thread.id} initial={thread.messages} me={me.id} locale={locale} />
      </IntlScope>
    </>
  );
}
