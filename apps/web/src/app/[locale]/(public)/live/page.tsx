import { pageMetadata } from '@/lib/meta';
import { LiveBadge, type StreamDetail } from '@/components/live/stream';
import { IntlScope } from '@/components/auth/scope';
import { Badge, EmptyState, LinkButton } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { tryPublicApi } from '@/lib/api';
import { Lock, Radio } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';

type Row = Omit<StreamDetail, 'access' | 'onStage' | 'media'>;

export async function generateMetadata() {
  const t = await getTranslations();
  return pageMetadata('/live', t('live.stream.discover'), t('live.stream.body'));
}

/** Who is live now, and what is coming up. */
export default async function LiveIndexPage() {
  const [t, locale, rows] = await Promise.all([getTranslations(), getLocale(), tryPublicApi<Row[]>('/streams', 10)]);
  const list = rows ?? [];
  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <h1 className="tracking-display font-display text-4xl font-semibold">{t('live.stream.discover')}</h1>
      <p className="mt-2 max-w-2xl text-muted">{t('live.stream.body')}</p>
      <div className="mt-8">
        {list.length === 0 ? <EmptyState icon={<Radio size={20} strokeWidth={1.5} />} title={t('live.stream.nothingLive')} description={t('live.stream.startHint')} action={<LinkButton href="/app/creator/live" arrow>{t('live.stream.goLive')}</LinkButton>} /> : (
          <IntlScope ns={['live']}>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {list.map((s) => (
                <Link key={s.id} href={`/live/${s.id}`} className="card hover-depth overflow-hidden p-0">
                  <div className="relative grid aspect-video place-items-center bg-[radial-gradient(circle_at_30%_20%,color-mix(in_srgb,var(--neon)_18%,transparent),transparent_60%),#080808]">
                    <Radio size={30} className="text-white/30" />
                    <span className="absolute start-3 top-3">{s.status === 'LIVE' ? <LiveBadge viewers={s.viewers} /> : <Badge tone="accent">{s.scheduledAt ? new Date(s.scheduledAt).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : t('live.common.scheduled')}</Badge>}</span>
                    {s.community?.visibility === 'PRIVATE' && <Lock size={15} className="absolute end-3 top-3 text-white/70" />}
                  </div>
                  <div className="p-4">
                    <p className="truncate font-medium">{s.title}</p>
                    <p className="mt-0.5 truncate text-sm text-muted">{s.host.name}{s.community && ` · ${s.community.name}`}</p>
                  </div>
                </Link>
              ))}
            </div>
          </IntlScope>
        )}
      </div>
    </div>
  );
}
