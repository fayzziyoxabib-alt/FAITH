'use client';

import { Modal, toast, useErrorMessage } from '@/components/ui/client';
import { Badge, buttonClass, EmptyState } from '@/components/ui/primitives';
import { Link, useRouter } from '@/i18n/navigation';
import { clientApi } from '@/lib/client';
import { Loader2, Plus, Radio } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { StreamDetail } from './stream';

type Row = Omit<StreamDetail, 'access' | 'onStage' | 'media'>;

/** A creator's broadcasts: make one (now or scheduled), then open its studio. */
export function StreamsHome({ streams, communities, locale }: { streams: Row[]; communities: { id: string; name: string; visibility: string }[]; locale: string }) {
  const t = useTranslations();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', communityId: '', when: '', record: true });

  const create = async () => {
    setBusy(true);
    try {
      const s = await clientApi<{ id: string }>('/streams', {
        body: {
          title: form.title, description: form.description || undefined, communityId: form.communityId || undefined,
          scheduledAt: form.when ? new Date(form.when).toISOString() : undefined, record: form.record,
        },
      });
      router.push(`/studio/${s.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  };

  const fmt = (d: string | null) => (d ? new Date(d).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '');
  return (
    <div className="space-y-6">
      <button onClick={() => setOpen(true)} className={buttonClass('primary', 'md')}><Plus size={16} />{t('live.stream.new')}</button>
      {streams.length === 0 ? <EmptyState icon={<Radio size={20} strokeWidth={1.5} />} title={t('live.stream.empty')} /> : (
        <div className="grid gap-3 sm:grid-cols-2">
          {streams.map((s) => (
            <div key={s.id} className="card flex flex-col gap-3 p-5">
              <div className="flex items-start justify-between gap-2">
                <p className="min-w-0 truncate font-medium">{s.title}</p>
                {s.status === 'LIVE' ? <Badge tone="negative">{t('live.common.live')}</Badge> : s.status === 'ENDED' ? <Badge>{t('live.common.ended')}</Badge> : <Badge tone="accent">{s.scheduledAt ? fmt(s.scheduledAt) : t('live.common.scheduled')}</Badge>}
              </div>
              <p className="text-sm text-muted">{s.community ? s.community.name : t('live.stream.public')}</p>
              <div className="flex flex-wrap gap-2">
                {s.status !== 'ENDED' && <Link href={`/studio/${s.id}`} className={buttonClass('primary', 'sm')}>{t('live.stream.studio')}</Link>}
                <Link href={`/live/${s.id}`} className={buttonClass('secondary', 'sm')}>{t('live.space.watch')}</Link>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={open} onOpenChange={setOpen} title={t('live.stream.new')}>
        <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-[0.8125rem] font-medium text-muted">{t('live.stream.titleLabel')}</span>
            <input required maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="fx-input" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[0.8125rem] font-medium text-muted">{t('live.stream.description')}</span>
            <textarea rows={3} maxLength={2000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="fx-input min-h-0 py-2" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[0.8125rem] font-medium text-muted">{t('live.stream.community')}</span>
            <select value={form.communityId} onChange={(e) => setForm({ ...form, communityId: e.target.value })} className="fx-input">
              <option value="">{t('live.stream.public')}</option>
              {communities.map((c) => <option key={c.id} value={c.id}>{c.name}{c.visibility === 'PRIVATE' ? ' 🔒' : ''}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[0.8125rem] font-medium text-muted">{t('live.stream.when')}</span>
            <input type="datetime-local" value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} className="fx-input" />
          </label>
          <label className="flex items-start gap-2.5 text-sm">
            <input type="checkbox" checked={form.record} onChange={(e) => setForm({ ...form, record: e.target.checked })} className="mt-0.5 size-4 accent-[var(--neon)]" />{t('live.rec.option')}
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className={buttonClass('secondary', 'md')}>{t('common.cancel')}</button>
            <button type="submit" disabled={busy || !form.title.trim()} className={buttonClass('primary', 'md')}>{busy && <Loader2 size={15} className="animate-spin" />}{t('live.stream.studio')}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
