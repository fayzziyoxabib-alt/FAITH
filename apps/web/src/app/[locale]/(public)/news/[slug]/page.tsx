import { IntlScope } from '@/components/auth/scope';
import { OrgLogo } from '@/components/campus/cards';
import { ApplyForm, type FormField } from '@/components/campus/posts';
import { Badge, EmptyState, LinkButton } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { api, getMe } from '@/lib/api';
import type { OrgBrandRow } from '@/lib/campus';
import { ApiError } from '@/lib/errors';
import { pageMetadata } from '@/lib/meta';
import { date, fileUrl } from '@/lib/format';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { CalendarClock, CalendarDays, ExternalLink, Lock, MapPin, Trophy, Users } from 'lucide-react';

type Post = {
  id: string; slug: string; kind: 'NEWS' | 'EVENT' | 'COMPETITION'; title: string; body: string; coverKey: string | null; status: string; membersOnly: boolean;
  startsAt: string | null; endsAt: string | null; location: string | null; onlineUrl: string | null; acceptEntries: boolean; formFields: FormField[] | null;
  capacity: number | null; applyBy: string | null; prize: string | null; resultsAt: string | null; createdAt: string;
  org: OrgBrandRow; member: boolean; editor: boolean; taken: number; open: boolean; full: boolean;
  mine: { id: string; status: string; answers: Record<string, string | number | boolean>; submissionUrl: string | null; score: number | null; rank: number | null; note: string | null; createdAt: string } | null;
  results: { rank: number; score: number | null; name: string; username: string }[];
};

async function load(slug: string): Promise<Post | 'members' | null> {
  try {
    return await api<Post>(`/news/${encodeURIComponent(slug)}`);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'MEMBERS_ONLY') return 'members';
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await load(slug).catch(() => null);
  return typeof p === 'object' && p ? pageMetadata(`/news/${p.slug}`, p.title, p.body) : {};
}

/** One news item, event or competition: details, the application form, and the results. */
export default async function NewsPost({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [t, locale, me, post] = await Promise.all([getTranslations(), getLocale(), getMe(), load(slug)]);
  if (!post) notFound();
  if (post === 'members') {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <EmptyState icon={<Lock size={20} />} title={t('campus.membersOnlyTitle')} description={t('campus.membersOnlyPost')} action={me ? undefined : <LinkButton href={`/login?next=/news/${slug}`}>{t('nav.login')}</LinkButton>} />
      </div>
    );
  }
  const when = (v: string | null) => (v ? date(v, locale, { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : null);
  const left = post.capacity ? Math.max(0, post.capacity - post.taken) : null;
  return (
    <article className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
      <Link href={`/orgs/${post.org.slug}`} className="mb-4 inline-flex items-center gap-2 text-sm text-muted hover:text-ink">
        <OrgLogo name={post.org.name} logoKey={post.org.logoKey} size={28} />{post.org.name}
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={post.kind === 'COMPETITION' ? 'warning' : post.kind === 'EVENT' ? 'accent' : 'neutral'}>{t(`campus.kinds.${post.kind}`)}</Badge>
        {post.status !== 'PUBLISHED' && <Badge>{t(`campus.posts.statuses.${post.status}`)}</Badge>}
        {post.membersOnly && <Badge>{t('campus.membersOnly')}</Badge>}
        {post.editor && <LinkButton href={`/app/campus/posts/${post.id}`} variant="ghost" size="sm" className="ms-auto">{t('campus.entries.manage')}</LinkButton>}
      </div>
      <h1 className="mt-3 text-3xl font-semibold sm:text-4xl">{post.title}</h1>
      <p className="mt-1 text-sm text-subtle">{date(post.createdAt, locale)}</p>
      {post.coverKey && <img src={fileUrl(post.coverKey)} alt="" className="mt-6 aspect-[2/1] w-full rounded-2xl border border-line object-cover" />}

      {post.kind !== 'NEWS' && (
        <dl className="card mt-6 grid gap-3 p-4 text-sm sm:grid-cols-2">
          {post.startsAt && <div className="flex items-start gap-2"><CalendarDays size={16} className="mt-0.5 text-neon" /><span><dt className="text-xs text-muted">{t('campus.starts')}</dt><dd>{when(post.startsAt)}</dd></span></div>}
          {post.endsAt && <div className="flex items-start gap-2"><CalendarDays size={16} className="mt-0.5 text-neon" /><span><dt className="text-xs text-muted">{t('campus.ends')}</dt><dd>{when(post.endsAt)}</dd></span></div>}
          {post.location && <div className="flex items-start gap-2"><MapPin size={16} className="mt-0.5 text-neon" /><span><dt className="text-xs text-muted">{t('campus.location')}</dt><dd>{post.location}</dd></span></div>}
          {post.onlineUrl && <div className="flex items-start gap-2"><ExternalLink size={16} className="mt-0.5 text-neon" /><span><dt className="text-xs text-muted">{t('campus.online')}</dt><dd><a href={post.onlineUrl} target="_blank" rel="noreferrer nofollow" className="break-all text-accent hover:underline">{post.onlineUrl}</a></dd></span></div>}
          {post.applyBy && <div className="flex items-start gap-2"><CalendarClock size={16} className="mt-0.5 text-neon" /><span><dt className="text-xs text-muted">{t('campus.applyBy')}</dt><dd>{when(post.applyBy)}</dd></span></div>}
          {post.capacity && <div className="flex items-start gap-2"><Users size={16} className="mt-0.5 text-neon" /><span><dt className="text-xs text-muted">{t('campus.places')}</dt><dd>{t('campus.placesLeft', { left: left ?? 0, total: post.capacity })}</dd></span></div>}
          {post.prize && <div className="flex items-start gap-2"><Trophy size={16} className="mt-0.5 text-neon" /><span><dt className="text-xs text-muted">{t('campus.prize')}</dt><dd>{post.prize}</dd></span></div>}
        </dl>
      )}

      <div className="mt-6 leading-relaxed whitespace-pre-wrap">{post.body}</div>

      {post.kind === 'COMPETITION' && post.results.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-3 flex items-center gap-2 font-sans text-lg font-semibold"><Trophy size={18} className="text-warning" />{t('campus.results')}</h2>
          <ol className="card divide-y divide-line">
            {post.results.map((r) => (
              <li key={`${r.rank}-${r.username}`} className="flex items-center gap-3 p-3 text-sm">
                <span className="w-8 font-semibold tabular-nums">#{r.rank}</span>
                <span className="flex-1">{r.name} <span className="text-xs text-muted">@{r.username}</span></span>
                {r.score !== null && <span className="tabular-nums">{t('campus.entries.scoreValue', { n: r.score })}</span>}
              </li>
            ))}
          </ol>
        </section>
      )}

      {post.kind !== 'NEWS' && post.acceptEntries && (
        <section className="card mt-10 p-5" id="apply">
          <h2 className="mb-1 font-sans text-lg font-semibold">{post.kind === 'COMPETITION' ? t('campus.enterTitle') : t('campus.applyTitle')}</h2>
          {post.mine && (
            <p className="mb-3 text-sm text-muted">
              {t('campus.yourStatus')} <Badge tone={post.mine.status === 'ACCEPTED' ? 'positive' : post.mine.status === 'REJECTED' ? 'negative' : 'neutral'}>{t(`campus.entries.statuses.${post.mine.status}`)}</Badge>
              {post.mine.rank ? ` · #${post.mine.rank}` : ''}{post.mine.note ? ` · ${post.mine.note}` : ''}
            </p>
          )}
          <IntlScope ns={['campus']}>
            <ApplyForm
              slug={post.slug} kind={post.kind} fields={post.formFields ?? []} mine={post.mine} open={post.open} full={post.full}
              signedIn={!!me} loginHref={`/${locale}/login?next=/news/${post.slug}`}
            />
          </IntlScope>
        </section>
      )}
    </article>
  );
}
