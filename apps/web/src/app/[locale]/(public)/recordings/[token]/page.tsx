import { AppWall, needsApp } from '@/components/apps/app-wall';
import { Watermark } from '@/components/live/stream';
import { Card } from '@/components/ui/primitives';
import { redirect } from '@/i18n/navigation';
import { api, getMe, mayCapture } from '@/lib/api';
import { ApiError } from '@/lib/errors';
import { date } from '@/lib/format';
import { Clock3 } from 'lucide-react';
import type { Metadata } from 'next';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import type { Recording } from '../../../app/recordings/page';

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

/** The private link of a finished broadcast or lesson. It works for 48 hours, signed in. */
export default async function WatchRecording({ params }: { params: Promise<{ token: string }> }) {
  const [{ token }, me, t, locale] = await Promise.all([params, getMe(), getTranslations(), getLocale()]);
  if (!me) return redirect({ href: `/login?next=${encodeURIComponent(`/recordings/${token}`)}`, locale });
  const r = await api<Recording>(`/recordings/${encodeURIComponent(token)}`).catch((e: unknown) => {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  });
  const wall = await needsApp(me);
  const when = (v: string) => date(v, locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tashkent' });
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      {r.status !== 'READY' ? <Card className="grid aspect-video place-items-center p-6 text-center text-muted">{t(r.status === 'FAILED' ? 'live.rec.failed' : 'live.rec.processing')}</Card>
        : wall ? <AppWall next={`/recordings/${token}`} className="aspect-video" />
        : (
          <div className="relative overflow-hidden rounded-3xl border border-line bg-black">
            <video src={`/api/v1/recordings/${token}/stream`} controls playsInline preload="metadata" controlsList="nodownload" disablePictureInPicture className="aspect-video w-full" data-testid="recording-player" />
            {!mayCapture(me) && <Watermark label={`${me.email} · ${me.id.slice(-6)}`} />}
          </div>
        )}
      <h1 className="mt-5 text-2xl font-semibold">{r.title}</h1>
      <p className="mt-1 text-sm text-muted">{[r.host, r.org, when(r.startedAt)].filter(Boolean).join(' · ')}</p>
      {r.expiresAt && <p className="mt-4 flex items-center gap-2 text-sm text-warning"><Clock3 size={15} />{t('live.rec.deletedAt', { date: when(r.expiresAt) })}</p>}
    </div>
  );
}
