import { OrgLogo } from '@/components/campus/cards';
import { Card, LinkButton, buttonClass } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { ADMIN_APP } from '@/lib/desktop';
import { ApiError } from '@/lib/errors';
import { date } from '@/lib/format';
import { Clock3, Download, KeyRound, LogIn } from 'lucide-react';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

/** A private address: never indexed, and not passed on to other sites. */
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

type Link = { name: string; type: string; logoKey: string | null; dueAt: string | null; issuedAt: string | null };

/** The private page an organization gets once it has paid: the admin app, and when its logins come. */
export default async function AccessPage({ params }: { params: Promise<{ token: string }> }) {
  const [{ token }, t, locale] = await Promise.all([params, getTranslations(), getLocale()]);
  const org = await api<Link>(`/access/${encodeURIComponent(token)}`).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const steps = [
    { icon: Download, title: t('campus.access.get1'), body: t('campus.access.get1Body') },
    { icon: KeyRound, title: t('campus.access.get2'), body: org.issuedAt ? t('campus.access.ready') : t('campus.access.due', { date: date(org.dueAt, locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tashkent' }) }) },
    { icon: LogIn, title: t('campus.access.get3'), body: t('campus.access.get3Body') },
  ];
  return (
    <div className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:py-20">
      <div className="flex items-center gap-4">
        <OrgLogo name={org.name} logoKey={org.logoKey} size={56} />
        <div className="min-w-0">
          <p className="text-sm text-muted">{t(`campus.org.types.${org.type}`)}</p>
          <p className="truncate font-display text-xl font-semibold">{org.name}</p>
        </div>
      </div>
      <h1 className="tracking-display mt-8 text-[length:var(--text-title)] leading-[1.06] font-semibold">{t('campus.access.welcome')}</h1>
      <p className="mt-4 max-w-2xl text-lg text-muted">{t('campus.access.welcomeBody')}</p>
      <div className="mt-8 flex flex-wrap gap-3">
        {ADMIN_APP.available
          ? <a href={ADMIN_APP.installer.url} className={buttonClass('primary', 'lg')} data-testid="admin-app"><Download aria-hidden className="size-4" />{t('campus.access.download', { size: ADMIN_APP.installer.size })}</a>
          : <p className="flex items-center gap-2 rounded-2xl border border-warning/40 px-4 py-3 text-sm"><Clock3 size={16} className="text-warning" />{t('campus.access.appSoon')}</p>}
        <LinkButton href="/console" variant="secondary" size="lg">{t('campus.access.signIn')}</LinkButton>
      </div>
      <ol className="mt-12 grid gap-4 md:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.title}>
            <Card className="h-full p-5">
              <span aria-hidden className="stat-icon"><s.icon size={18} /></span>
              <p className="mt-4 font-semibold"><span className="me-1.5 text-subtle tabular-nums">{i + 1}.</span>{s.title}</p>
              <p className="mt-1 text-sm text-muted">{s.body}</p>
            </Card>
          </li>
        ))}
      </ol>
      <p className="mt-8 text-sm text-subtle">{t('campus.access.private')}</p>
    </div>
  );
}
