import { CopyLink } from '@/components/commerce/buy-link';
import { ActionButton } from '@/components/ui/client';
import { Badge, EmptyState, LinkButton, PageHeader } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { duration } from '@/lib/campus';
import { date } from '@/lib/format';
import { pageContext } from '@/lib/page';
import { Clapperboard } from 'lucide-react';

export type Recording = {
  id: string; token: string; title: string; kind: 'stream' | 'meeting'; status: 'RECORDING' | 'READY' | 'FAILED'; host: string; org: string | null;
  durationSec: number | null; startedAt: string; endedAt: string | null; expiresAt: string | null; canDelete: boolean;
};

export async function generateMetadata() {
  const { t } = await pageContext();
  return { title: t('live.rec.title') };
}

/** Finished broadcasts and lessons: one's own, and for a rector every one held at their campus. */
export default async function Recordings() {
  const { t, locale } = await pageContext();
  const { available, items } = await api<{ available: boolean; items: Recording[] }>('/recordings');
  const when = (v: string) => date(v, locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tashkent' });
  return (
    <>
      <PageHeader title={t('live.rec.title')} description={t('live.rec.body')} />
      {!available && <p className="mb-6 rounded-2xl border border-warning/40 p-4 text-sm">{t('live.rec.unavailable')}</p>}
      {items.length === 0 ? <EmptyState icon={<Clapperboard size={20} strokeWidth={1.5} />} title={t('live.rec.empty')} /> : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((r) => (
            <li key={r.id} className="card flex flex-col gap-3 p-5" data-testid="recording">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 font-medium">{r.title}</p>
                <Badge tone={r.status === 'READY' ? 'positive' : r.status === 'FAILED' ? 'negative' : 'warning'}>{t(`live.rec.status.${r.status}`)}</Badge>
              </div>
              <p className="text-xs text-muted">{[r.host, r.org, when(r.startedAt), duration(r.durationSec)].filter(Boolean).join(' · ')}</p>
              {r.expiresAt && <p className="text-xs text-warning">{t('live.rec.deletedAt', { date: when(r.expiresAt) })}</p>}
              <div className="mt-auto flex flex-wrap items-center gap-2">
                {r.status === 'READY' && <LinkButton href={`/recordings/${r.token}`} size="sm">{t('live.rec.watch')}</LinkButton>}
                {r.status === 'READY' && <CopyLink path={`/recordings/${r.token}`} label={t('live.rec.copy')} copied={t('live.common.copied')} />}
                {r.canDelete && <ActionButton endpoint={`/recordings/${r.id}`} method="DELETE" variant="ghost" className="ms-auto" label={t('common.delete')} confirm={{ title: t('live.rec.deleteTitle'), body: t('live.rec.deleteBody'), danger: true }} />}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
