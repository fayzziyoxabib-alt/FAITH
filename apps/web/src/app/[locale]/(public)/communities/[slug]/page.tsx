import { IntlScope } from '@/components/auth/scope';
import { PostComposer } from '@/components/communities/post-composer';
import { DrmPlayer } from '@/components/courses/drm-player';
import { ProtectedVideo } from '@/components/courses/protected-video';
import { ActionButton, AutoForm } from '@/components/ui/client';
import { Badge, Breadcrumbs, Card, EmptyState, LinkButton } from '@/components/ui/primitives';
import { api, getMe, mayCapture, publicApi, tryPublicApi } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { redirect } from '@/i18n/navigation';
import { date } from '@/lib/format';
import { isInApp } from '@/lib/in-app';
import { Lock, MessagesSquare, Radio } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { recordMetadata } from '@/lib/meta';

type Author = { profile: { displayName: string } | null };
type View = {
  slug: string; name: string; description: string; visibility: string; canRead: boolean;
  member: { status: string; role: string } | null;
  product: { slug: string } | null;
  _count: { members: number };
  live?: { id: string; title: string }[];
  posts: { id: string; title: string; body: string; createdAt: string; hasVideo: boolean; drm?: boolean; author: Author; comments: { id: string; body: string; author: Author }[] }[];
};

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return recordMetadata<View>(`/communities/${slug}`, `/communities/${slug}`, (c) => ({ title: c.name, description: c.description }));
}

export default async function CommunityPage({ params }: { params: Promise<{ slug: string }> }) {
  const [{ slug }, t, locale, me, drm] = await Promise.all([params, getTranslations(), getLocale(), getMe(), tryPublicApi<{ enabled: boolean }>('/drm/config', 60)]);
  const c = await (me ? api<View>(`/communities/${slug}`) : publicApi<View>(`/communities/${slug}`, 15)).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  if (c.product && !c.canRead && await isInApp()) return redirect({ href: '/in-app', locale });
  const member = c.member?.status === 'ACTIVE';
  const viewer = me ? `${me.email} · ${me.id.slice(-6)}` : t('courses.video.guest');
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <Breadcrumbs label={t('common.breadcrumbs')} items={[{ label: t('communities.title'), href: '/communities' }, { label: c.name }]} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="tracking-display text-3xl font-semibold">{c.name}</h1>
          <p className="mt-1.5 text-muted">{c.description}</p>
          <p className="mt-2 flex items-center gap-2 text-sm text-subtle"><Badge>{t(`communities.${c.visibility}`)}</Badge>{t('communities.memberCount', { count: c._count.members })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {me && c.canRead && <LinkButton href={`/space/${c.slug}`} variant="primary" size="md"><MessagesSquare size={16} />{t('live.space.open')}</LinkButton>}
          {member && <IntlScope ns={['communities']}><PostComposer slug={c.slug} canVideo={c.member?.role !== 'MEMBER'} drm={!!drm?.enabled && c.visibility === 'PRIVATE'} /></IntlScope>}
          {!member && me && c.visibility === 'PUBLIC' && <ActionButton endpoint={`/communities/${c.slug}/join`} label={t('communities.join')} variant="primary" size="md" />}
          {!me && <LinkButton href={`/login?next=/communities/${c.slug}`}>{t('communities.join')}</LinkButton>}
        </div>
      </div>
      {c.canRead && (c.live ?? []).map((s) => (
        <LinkButton key={s.id} href={`/live/${s.id}`} variant="secondary" className="mt-6 w-full justify-start">
          <span className="live-dot" /><Radio size={16} className="text-[#ff3b3b]" /><span className="truncate">{t('live.space.liveNow')}: {s.title}</span>
        </LinkButton>
      ))}
      <div className="mt-8">
        {!c.canRead ? (
          <EmptyState
            icon={<Lock size={20} strokeWidth={1.5} />} title={t('communities.privateTitle')} description={t('communities.privateBody')}
            action={c.product && <LinkButton href={`/marketplace/${c.product.slug}`}>{t('communities.getAccess')}</LinkButton>}
          />
        ) : c.posts.length === 0 ? <EmptyState title={t('communities.noPosts')} /> : (
          <div className="space-y-3">
            {c.posts.map((p) => (
              <Card key={p.id} className="p-5">
                <p className="text-xs text-subtle">{p.author.profile?.displayName} · {date(p.createdAt, locale)}</p>
                <h2 className="mt-1 font-sans font-semibold">{p.title}</h2>
                <p className="mt-1.5 text-sm whitespace-pre-wrap text-muted">{p.body}</p>
                {p.hasVideo && (
                  <IntlScope ns={['courses', 'protect']}>
                    {/* A private (VIP) community's video is paid content and fully protected. */}
                    {p.drm
                      ? <DrmPlayer endpoint={`/posts/${p.id}/playback`} contentId={p.id} />
                      : <ProtectedVideo src={`/api/v1/posts/${p.id}/stream`} contentId={p.id} viewer={viewer} protect={c.visibility === 'PRIVATE'} capture={mayCapture(me)} />}
                  </IntlScope>
                )}
                {p.comments.length > 0 && <ul className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm">{p.comments.map((x) => <li key={x.id}><span className="font-medium">{x.author.profile?.displayName}</span> <span className="text-muted">{x.body}</span></li>)}</ul>}
                {member && <div className="mt-3"><AutoForm endpoint={`/posts/${p.id}/comments`} resetOnSuccess submitLabel={t('communities.comment')} fields={[{ name: 'body', label: t('communities.yourComment'), required: true }]} /></div>}
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
