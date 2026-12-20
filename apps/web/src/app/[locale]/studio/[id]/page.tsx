import { AppWall, needsApp } from '@/components/apps/app-wall';
import { IntlScope } from '@/components/auth/scope';
import { StudioApp } from '@/components/live/studio';
import type { StreamDetail } from '@/components/live/stream';
import { redirect } from '@/i18n/navigation';
import { api, getMe } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import type { Metadata } from 'next';
import { getLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** The host's studio for one broadcast. Only its host gets in. */
export default async function StudioPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, me, locale] = await Promise.all([params, getMe(), getLocale()]);
  if (!me) return redirect({ href: `/login?next=/studio/${id}`, locale });
  const stream = await api<StreamDetail>(`/streams/${id}`).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  if (!stream.access.host) notFound();
  if (await needsApp(me)) return <main className="grid min-h-svh place-items-center p-4"><AppWall next={`/studio/${id}`} /></main>;
  return <IntlScope ns={['live']}><StudioApp stream={stream} /></IntlScope>;
}
