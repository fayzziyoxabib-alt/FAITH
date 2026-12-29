import { pageMetadata } from '@/lib/meta';
import { AppWall, needsApp } from '@/components/apps/app-wall';
import { IntlScope } from '@/components/auth/scope';
import { OrgLogo, VideoTile } from '@/components/campus/cards';
import { VideoPlayer } from '@/components/campus/videos';
import { BuyNow } from '@/components/commerce/buy-link';
import { EmptyState, LinkButton } from '@/components/ui/primitives';
import { FormDialog } from '@/components/ui/client';
import { mayWork } from '@/lib/plan';
import { VideoComments } from '@/components/video/comments';
import { Link, redirect } from '@/i18n/navigation';
import { api, getMe } from '@/lib/api';
import { unsold } from '@/lib/app-gate';
import type { VideoCard } from '@/lib/campus';
import { isInApp } from '@/lib/in-app';
import { ApiError } from '@/lib/errors';
import { date, fileUrl, money, numberCompact } from '@/lib/format';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Eye, Lock } from 'lucide-react';

type Full = VideoCard & {
  description: string; status: string; visibility: string; mine: boolean; locked: boolean;
  owner: { profile: { displayName: string; username: string; avatarKey: string | null } | null };
  org: { name: string; slug: string; logoKey: string | null } | null;
  more: (VideoCard & { owner: { profile: { displayName: string } | null }; org: { name: string } | null })[];
};

async function load(id: string): Promise<Full | 'members' | null> {
  try {
    return await api<Full>(`/videos/${encodeURIComponent(id)}`);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'MEMBERS_ONLY') return 'members';
    if (err instanceof ApiError && (err.status === 404 || err.status === 403)) return null;
    throw err;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const v = await load(id).catch(() => null);
  return typeof v === 'object' && v ? pageMetadata(`/videos/${id}`, v.title, v.description) : {};
}

/** Watching a video. Members-only videos open for the organization's own people. */
export default async function WatchVideo({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [t, locale, me, v, appView] = await Promise.all([getTranslations(), getLocale(), getMe(), load(id), isInApp()]);
  if (!v) notFound();
  if (v === 'members') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <EmptyState
          icon={<Lock size={20} />} title={t('campus.membersOnlyTitle')} description={t('campus.membersOnlyBody')}
          action={me ? <LinkButton href="/app/campus">{t('campus.title')}</LinkButton> : <LinkButton href={`/login?next=/videos/${id}`}>{t('nav.login')}</LinkButton>}
        />
      </div>
    );
  }
  // The phone apps' web view offers nothing to buy: a paid video not bought yet leads to the note instead.
  if (appView && v.locked) return redirect({ href: '/in-app', locale });
  const more = appView ? unsold(v.more) : v.more;
  const inApp = await needsApp(me);
  const wall = !v.locked && inApp;
  const plan = v.locked ? v.product?.variants[0] : undefined;
  const price = v.product ? money(v.product.priceFromMinor, v.product.currency, locale) : null;
  const channel = v.org ? { name: v.org.name, href: `/orgs/${v.org.slug}`, logo: v.org.logoKey } : { name: v.owner.profile?.displayName ?? '', href: `/creators/${v.owner.profile?.username ?? ''}`, logo: v.owner.profile?.avatarKey ?? null };
  return (
    <div className="mx-auto grid max-w-[92rem] gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[1fr_22rem] lg:px-8">
      <div className="min-w-0">
        {v.locked ? (
          <div className="relative isolate grid place-items-center sm:aspect-video overflow-hidden rounded-3xl border border-line bg-black p-5 text-center text-white" data-theme="dark" data-testid="video-locked">
            {v.thumbKey && <img src={fileUrl(v.thumbKey)} alt="" className="absolute inset-0 -z-10 size-full scale-105 object-cover opacity-45 blur-md" />}
            <div className="lq w-full max-w-sm rounded-3xl p-5 sm:p-7">
              <Lock aria-hidden className="mx-auto text-neon" size={24} />
              <p className="mt-2 text-sm text-white/75">{t('campus.videos.paidTitle')}</p>
              <p className="mt-1 mb-4 font-display text-3xl font-semibold tabular-nums">{price}</p>
              {plan && v.product?.status === 'PUBLISHED'
                ? me ? <BuyNow variantId={plan.id} label={t('campus.videos.payAndWatch')} /> : <LinkButton href={`/login?next=/videos/${v.id}`} size="lg" arrow className="w-full">{t('campus.videos.payAndWatch')}</LinkButton>
                : <p className="text-sm">{t('campus.videos.notOnSale')}</p>}
            </div>
          </div>
        ) : wall ? <AppWall next={`/videos/${v.id}`} className="sm:aspect-video" />
          : <VideoPlayer id={v.id} poster={v.thumbKey ? fileUrl(v.thumbKey) : undefined} />}
        <h1 className="mt-4 text-2xl font-semibold">{v.title}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <Link href={channel.href} className="flex items-center gap-2 font-medium hover:text-neon">
            <OrgLogo name={channel.name} logoKey={channel.logo} size={36} className="rounded-full" />{channel.name}
          </Link>
          <span className="flex items-center gap-1.5 text-muted"><Eye size={14} />{t('campus.views', { n: numberCompact(v.views, locale) })} · {date(v.createdAt, locale)}</span>
          {v.visibility !== 'PUBLIC' && <span className="rounded-md border border-line px-2 py-0.5 text-xs">{t(`campus.videos.vis.${v.visibility}`)}</span>}
          {!v.mine && !(appView && me && !mayWork(me)) && (
            <span className="ms-auto" data-testid="message-owner">
              {!me ? <LinkButton href={`/login?next=/videos/${v.id}`} variant="secondary" size="sm">{t('campus.videos.message')}</LinkButton>
                : !mayWork(me) ? <LinkButton href="/app/billing" variant="secondary" size="sm" title={t('videoComments.proOnly')}>{t('campus.videos.message')}</LinkButton>
                : inApp ? <LinkButton href={`/open?next=${encodeURIComponent(`/videos/${v.id}`)}`} variant="secondary" size="sm">{t('campus.videos.message')}</LinkButton>
                  : (
                    <FormDialog
                      trigger={t('campus.videos.message')} title={t('campus.videos.message')} description={t('campus.videos.messageBody')} triggerVariant="secondary"
                      endpoint={`/videos/${v.id}/message`} submitLabel={t('app.messages.send')} redirectTo="/app/messages/{id}"
                      fields={[{ name: 'body', label: t('campus.videos.messageText'), type: 'textarea', required: true }]}
                    />
                  )}
            </span>
          )}
          {v.mine && <LinkButton href="/app/videos" variant="ghost" size="sm" className="ms-auto">{t('campus.editVideo')}</LinkButton>}
        </div>
        {v.description && <p className="card mt-4 p-4 text-sm leading-relaxed whitespace-pre-wrap">{v.description}</p>}
        <IntlScope ns={['videoComments', 'badges']}>
          <VideoComments videoId={v.id} me={me ? { name: me.profile?.displayName ?? '' } : null} loginHref={`/login?next=${encodeURIComponent(`/videos/${v.id}#comments`)}`} upgrade={!appView} />
        </IntlScope>
      </div>
      <aside className="space-y-4">
        <p className="eyebrow">{t('campus.moreVideos')}</p>
        {more.length === 0 ? <p className="text-sm text-muted">{t('campus.noMore')}</p> : more.map((m) => <VideoTile key={m.id} video={m} sub={m.org?.name ?? m.owner.profile?.displayName} />)}
      </aside>
    </div>
  );
}
