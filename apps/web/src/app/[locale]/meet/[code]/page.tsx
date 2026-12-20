import { AppWall, needsApp } from '@/components/apps/app-wall';
import { IntlScope } from '@/components/auth/scope';
import { MeetingApp, type MeetingInfo } from '@/components/live/meeting';
import { api, getMe, publicApi } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** A meeting behind its link. Full screen, outside the site's navigation, like Google Meet. */
export default async function MeetPage({ params }: { params: Promise<{ code: string }> }) {
  const [{ code }, me] = await Promise.all([params, getMe()]);
  const info = await (me ? api<MeetingInfo>(`/meetings/${code}`) : publicApi<MeetingInfo>(`/meetings/${code}`, 0)).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  if (await needsApp(me, 'meetings')) return <main className="grid min-h-svh place-items-center p-4"><AppWall next={`/meet/${code}`} /></main>;
  return (
    <IntlScope ns={['live']}>
      <MeetingApp meeting={info} me={me ? { id: me.id, name: me.profile?.displayName ?? me.email } : null} />
    </IntlScope>
  );
}
