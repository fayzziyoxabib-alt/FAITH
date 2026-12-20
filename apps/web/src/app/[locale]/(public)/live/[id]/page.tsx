import { AppWall, needsApp } from '@/components/apps/app-wall';
import { IntlScope } from '@/components/auth/scope';
import { BroadcastViewer, StreamChat, type StreamDetail } from '@/components/live/stream';
import { Badge, Breadcrumbs, LinkButton } from '@/components/ui/primitives';
import { api, getMe, mayCapture, publicApi } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const s = await publicApi<StreamDetail>(`/streams/${id}`, 30).catch(() => null);
  return { title: s?.title ?? 'Live' };
}

/** The watch page: the broadcast, its live chat and who is hosting. */
export default async function LivePage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, me, t, locale] = await Promise.all([params, getMe(), getTranslations(), getLocale()]);
  const stream = await (me ? api<StreamDetail>(`/streams/${id}`) : publicApi<StreamDetail>(`/streams/${id}`, 0)).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const wall = stream.access.allowed && await needsApp(me);
  const vip = stream.community?.visibility === 'PRIVATE';
  const watermark = vip && me && !mayCapture(me) ? `${me.email} · ${me.id.slice(-6)}` : null;
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <Breadcrumbs label={t('common.breadcrumbs')} items={[{ label: t('live.stream.title'), href: '/live' }, { label: stream.title }]} />
      <IntlScope ns={['live']}>
        <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
          <div className="min-w-0">
            {wall ? <AppWall next={`/live/${stream.id}`} className="sm:aspect-video" /> : <BroadcastViewer stream={stream} me={me ? { id: me.id, name: me.profile?.displayName ?? me.email } : null} watermark={watermark} locale={locale} />}
            <div className="mt-5 flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h1 className="font-display text-2xl font-semibold tracking-tight">{stream.title}</h1>
                <p className="mt-1 text-sm text-muted">
                  {stream.host.name}
                  {stream.community && <> · {stream.community.name}</>}
                  {vip && <Badge className="ms-2">{t('communities.PRIVATE')}</Badge>}
                </p>
                {stream.description && <p className="mt-3 max-w-2xl text-sm whitespace-pre-wrap text-muted">{stream.description}</p>}
              </div>
              {stream.community && <LinkButton href={`/communities/${stream.community.slug}`} variant="secondary" size="sm">{stream.community.name}</LinkButton>}
            </div>
          </div>
          {stream.access.allowed && !wall && (
            <aside className="card flex h-[32rem] flex-col overflow-hidden p-0 lg:h-[calc(100svh-10rem)]">
              <p className="border-b border-line px-4 py-3 text-sm font-semibold">{t('live.stream.chat')}</p>
              <div className="min-h-0 flex-1">
                <StreamChat streamId={stream.id} me={me ? { id: me.id } : null} moderator={stream.access.moderator} open={stream.status !== 'ENDED'} />
              </div>
            </aside>
          )}
        </div>
      </IntlScope>
    </div>
  );
}
