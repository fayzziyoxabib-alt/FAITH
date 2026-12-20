import { AppWall, needsApp } from '@/components/apps/app-wall';
import { IntlScope } from '@/components/auth/scope';
import { MessageAlerts } from '@/components/live/alerts';
import { SpaceApp, type Space } from '@/components/live/space/space-app';
import { redirect } from '@/i18n/navigation';
import { api, getMe } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** A community's live space: chat channels, voice rooms, who is online. Signed-in only. */
export default async function SpacePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ c?: string }> }) {
  const [{ slug }, { c }, me, locale, t] = await Promise.all([params, searchParams, getMe(), getLocale(), getTranslations()]);
  if (!me) return redirect({ href: `/login?next=/space/${slug}`, locale });
  const space = await api<Space>(`/spaces/${slug}`).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  if (await needsApp(me)) return <main className="grid min-h-svh place-items-center p-4"><AppWall next={`/space/${slug}`} /></main>;
  return (
    <IntlScope ns={['live', 'communities']}>
      <SpaceApp space={space} me={{ id: me.id, name: me.profile?.displayName ?? me.email }} locale={locale} initial={typeof c === 'string' ? c : undefined} />
      <MessageAlerts meId={me.id} callLabel={t('live.dm.call')} />
    </IntlScope>
  );
}
