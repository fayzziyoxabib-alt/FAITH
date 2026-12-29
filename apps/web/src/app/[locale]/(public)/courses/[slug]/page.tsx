import { IntlScope } from '@/components/auth/scope';
import { DrmPlayer } from '@/components/courses/drm-player';
import { ProtectedVideo } from '@/components/courses/protected-video';
import { Approx } from '@/components/money/currency';
import { ActionButton } from '@/components/ui/client';
import { Badge, Breadcrumbs, Card, LinkButton, SectionTitle, cx } from '@/components/ui/primitives';
import { api, getMe, mayCapture, publicApi } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { money } from '@/lib/format';
import { isInApp } from '@/lib/in-app';
import { CheckCircle2, ClipboardCheck, Lock, PlayCircle } from 'lucide-react';
import { OrgLogo } from '@/components/campus/cards';
import { Link, redirect } from '@/i18n/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { recordMetadata } from '@/lib/meta';
import { courseFacts } from '@/lib/structured';
import { JsonLd } from '@/components/seo/json-ld';

type Lesson = { id: string; title: string; durationSec: number | null; isPreview: boolean; completed: boolean; locked: boolean; body: string | null; hasVideo: boolean; drm?: boolean; hasQuiz?: boolean };
type Course = {
  slug: string; title: string; summary: string; language?: string; level: string; access: boolean; enrolled: boolean; completedAt: string | null;
  /** How the viewer got in: their own purchase, enrollment, membership of the organization, or teaching it. */
  accessBy?: string | null; membersFree?: boolean;
  org?: { name: string; slug: string; logoKey: string | null } | null;
  creator: { profile: { displayName: string } | null };
  product: { slug: string; priceFromMinor: string; currency: string } | null;
  sections: { id: string; title: string; lessons: Lesson[] }[];
};

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return recordMetadata<Course>(`/courses/${slug}`, `/courses/${slug}`, (c) => ({ title: c.title, description: c.summary }));
}

export default async function CoursePage({ params }: { params: Promise<{ slug: string }> }) {
  const [{ slug }, t, locale, me, inApp] = await Promise.all([params, getTranslations(), getLocale(), getMe(), isInApp()]);
  const c = await (me ? api<Course>(`/courses/${slug}`) : publicApi<Course>(`/courses/${slug}`, 30)).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  // Someone who already has the course studies it in the app as well; nobody is offered it there.
  if (inApp && c.product && !c.access) return redirect({ href: '/in-app', locale });
  const lessons = c.sections.flatMap((s) => s.lessons);
  // The viewer's own address on the frame: a recording that leaks says who made it.
  const viewer = me ? `${me.email} · ${me.id.slice(-6)}` : t('courses.video.guest');
  const done = lessons.filter((l) => l.completed).length;
  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      {!inApp && <JsonLd data={courseFacts(locale, t('courses.title'), c)} />}
      <Breadcrumbs label={t('common.breadcrumbs')} items={[{ label: t('courses.title'), href: '/courses' }, { label: c.title }]} />
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
        {c.creator.profile?.displayName}
        {c.org && <Link href={`/orgs/${c.org.slug}`} className="inline-flex items-center gap-1.5 hover:text-ink"><OrgLogo name={c.org.name} logoKey={c.org.logoKey} size={20} className="rounded-md" />{c.org.name}</Link>}
        {c.org && c.membersFree && <Badge tone="positive">{t('campus.freeForMembers')}</Badge>}
      </p>
      <h1 className="tracking-display mt-1 text-3xl font-semibold sm:text-4xl">{c.title}</h1>
      <p className="mt-2 text-muted">{c.summary}</p>
      <div className="mt-3 flex items-center gap-2"><Badge>{t(`courses.levels.${c.level}`)}</Badge>{c.completedAt && <Badge tone="positive">{t('courses.completed')}</Badge>}</div>
      <Card className="mt-6 flex flex-wrap items-center justify-between gap-3 p-4">
        {c.access ? (
          <p className="text-sm" data-testid="course-progress">{t('courses.progress', { done, total: lessons.length })}</p>
        ) : c.product ? (
          <>
            <span className="font-display text-xl font-semibold tabular-nums">{money(c.product.priceFromMinor, c.product.currency, locale)}<Approx minor={c.product.priceFromMinor} currency={c.product.currency} /></span>
            <LinkButton href={`/marketplace/${c.product.slug}`}>{t('courses.buy')}</LinkButton>
          </>
        ) : me ? (
          <ActionButton endpoint={`/courses/${c.slug}/enroll`} label={t('courses.enroll')} variant="primary" size="md" />
        ) : <LinkButton href={`/login?next=/courses/${c.slug}`}>{t('courses.enroll')}</LinkButton>}
      </Card>
      <div className="mt-8 space-y-6">
        {c.sections.map((s) => (
          <section key={s.id}>
            <SectionTitle title={s.title} />
            <ul className="card divide-y divide-line">
              {s.lessons.map((l) => (
                <li key={l.id} className="p-4">
                  <details open={!l.locked && !l.completed}>
                    <summary className={cx('flex cursor-pointer items-center gap-2 text-sm font-medium', l.locked && 'cursor-default text-muted')}>
                      {l.completed ? <CheckCircle2 size={16} className="text-positive" /> : l.locked ? <Lock size={14} /> : null}
                      <span className="flex-1">{l.title}</span>
                      {l.hasVideo && <PlayCircle size={15} className={l.locked ? 'text-subtle' : 'text-neon'} aria-label={t('courses.video.has')} />}
                      {l.isPreview && <Badge tone="accent">{t('app.creator.previewBadge')}</Badge>}
                    </summary>
                    {l.hasVideo && !l.locked && (
                      <IntlScope ns={['courses', 'protect']}>
                        {l.drm
                          ? <DrmPlayer endpoint={`/lessons/${l.id}/playback`} contentId={l.id} />
                          : <ProtectedVideo src={`/api/v1/lessons/${l.id}/stream`} contentId={l.id} viewer={viewer} protect={!l.isPreview} capture={mayCapture(me)} beat={!!me && c.access} />}
                      </IntlScope>
                    )}
                    {l.body && <p className="mt-3 text-sm leading-relaxed whitespace-pre-wrap text-muted">{l.body}</p>}
                    {!l.locked && c.access && me && (l.hasQuiz || !l.completed) && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {l.hasQuiz && <LinkButton href={`/app/learn/${l.id}/quiz?course=${c.slug}`} size="sm" variant={l.completed ? 'secondary' : 'primary'}><ClipboardCheck size={14} />{t('campus.quiz.take')}</LinkButton>}
                        {/* With a test, passing it is what completes the lesson. */}
                        {!l.completed && !l.hasQuiz && <ActionButton endpoint={`/lessons/${l.id}/complete`} label={t('courses.markDone')} />}
                      </div>
                    )}
                  </details>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
