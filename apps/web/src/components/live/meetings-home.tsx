'use client';

import { ConfirmDialog, Modal, toast, useErrorMessage } from '@/components/ui/client';
import { Badge, buttonClass, EmptyState } from '@/components/ui/primitives';
import { Link, useRouter } from '@/i18n/navigation';
import { clientApi } from '@/lib/client';
import { CalendarPlus, Keyboard, Loader2, Trash2, Video } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CopyLink, type MeetingInfo } from './meeting';

const CODE = /([a-z]{3}-[a-z]{4}-[a-z]{3})/i;

/** The meetings home: start now, schedule, join by code, and the list of my meetings. */
export function MeetingsHome({ meetings, locale, communityId, canRecord = false, recordDefault = false }: { meetings: MeetingInfo[]; locale: string; communityId?: string; canRecord?: boolean; recordDefault?: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', when: '', waitingRoom: false, allowGuests: true, muteOnEntry: false, record: recordDefault });
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeBusy, setRemoveBusy] = useState(false);

  const remove = async () => {
    if (!removing) return;
    setRemoveBusy(true);
    try {
      await clientApi(`/meetings/${removing}`, { method: 'DELETE' });
      setRemoving(null);
      router.refresh();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setRemoveBusy(false);
    }
  };

  const create = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const m = await clientApi<MeetingInfo>('/meetings', { body: { ...body, ...(communityId ? { communityId } : {}) } });
      return m;
    } catch (e) {
      toast.error(errorMessage(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const startNow = async () => {
    const m = await create({});
    if (m) router.push(`/meet/${m.code}`);
  };

  const schedule = async () => {
    const m = await create({
      title: form.title || undefined, scheduledAt: form.when ? new Date(form.when).toISOString() : undefined,
      waitingRoom: form.waitingRoom, allowGuests: form.allowGuests, muteOnEntry: form.muteOnEntry, record: form.record,
    });
    if (!m) return;
    setOpen(false);
    toast.success(t('common.saved'));
    router.refresh();
  };

  const joinByCode = () => {
    const found = CODE.exec(code.trim());
    if (found) router.push(`/meet/${found[1]!.toLowerCase()}`);
    else toast.error(t('live.meet.notFound'));
  };

  const fmt = (d: string | null) => (d ? new Date(d).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const upcoming = meetings.filter((m) => !m.endedAt);
  const recent = meetings.filter((m) => m.endedAt);

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <button onClick={() => void startNow()} disabled={busy} className={buttonClass('primary', 'md')}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Video size={16} />}{t('live.meet.instant')}
        </button>
        <button onClick={() => setOpen(true)} className={buttonClass('secondary', 'md')}><CalendarPlus size={16} />{t('live.meet.schedule')}</button>
        <form onSubmit={(e) => { e.preventDefault(); joinByCode(); }} className="flex flex-1 gap-2 sm:max-w-sm">
          <label className="relative flex-1">
            <Keyboard size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-subtle" />
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t('live.meet.codePlaceholder')} aria-label={t('live.meet.codePlaceholder')} className="fx-input ps-9" />
          </label>
          <button type="submit" disabled={!code.trim()} className={buttonClass('ghost', 'md')}>{t('live.meet.join')}</button>
        </form>
      </div>

      {meetings.length === 0 ? <EmptyState icon={<Video size={20} strokeWidth={1.5} />} title={t('live.meet.empty')} /> : (
        <>
          {[{ title: t('live.meet.upcoming'), rows: upcoming }, { title: t('live.meet.recent'), rows: recent }].filter((g) => g.rows.length > 0).map((g) => (
            <section key={g.title}>
              <h2 className="eyebrow mb-3">{g.title}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {g.rows.map((m) => (
                  <div key={m.code} className="card flex flex-col gap-3 p-5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-medium">{m.title}</p>
                        <p className="mt-0.5 font-mono text-xs text-subtle">{m.code}</p>
                      </div>
                      {m.endedAt ? <Badge>{t('live.common.ended')}</Badge> : m.startedAt ? <Badge tone="positive">{t('live.common.live')}</Badge> : m.scheduledAt ? <Badge tone="accent">{fmt(m.scheduledAt)}</Badge> : null}
                    </div>
                    <p className="text-sm text-muted">{m.community ? m.community.name : t('live.meet.hostedBy', { name: m.host.name })}</p>
                    {(!m.endedAt || m.role === 'host') && (
                      <div className="flex flex-wrap gap-2">
                        {!m.endedAt && <Link href={`/meet/${m.code}`} className={buttonClass('primary', 'sm')}>{t('live.meet.join')}</Link>}
                        {!m.endedAt && <CopyLink code={m.code} />}
                        {m.role === 'host' && (
                          <button type="button" onClick={() => setRemoving(m.code)} className={buttonClass('ghost', 'sm', 'ms-auto text-negative')}>
                            <Trash2 size={15} />{t('common.delete')}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </>
      )}

      <Modal open={open} onOpenChange={setOpen} title={t('live.meet.schedule')}>
        <form onSubmit={(e) => { e.preventDefault(); void schedule(); }} className="space-y-4">
          <label className="block">
            <span className="mb-1.5 block text-[0.8125rem] font-medium text-muted">{t('live.meet.titleLabel')}</span>
            <input value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} className="fx-input" />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-[0.8125rem] font-medium text-muted">{t('live.meet.when')}</span>
            <input type="datetime-local" value={form.when} onChange={(e) => setForm({ ...form, when: e.target.value })} className="fx-input" />
          </label>
          {([
            ['waitingRoom', 'live.meet.waitingRoom'],
            ...(communityId ? [] : [['allowGuests', 'live.meet.allowGuests'] as const]),
            ['muteOnEntry', 'live.meet.muteOnEntry'],
            ...(canRecord ? [['record', 'live.rec.option'] as const] : []),
          ] as const satisfies readonly (readonly ['waitingRoom' | 'allowGuests' | 'muteOnEntry' | 'record', string])[]).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2.5 text-sm">
              <input type="checkbox" checked={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.checked })} className="size-4 accent-[var(--neon)]" />
              {t(label)}
            </label>
          ))}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setOpen(false)} className={buttonClass('secondary', 'md')}>{t('common.cancel')}</button>
            <button type="submit" disabled={busy} className={buttonClass('primary', 'md')}>{busy && <Loader2 size={15} className="animate-spin" />}{t('common.create')}</button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={!!removing} onOpenChange={(v) => { if (!v) setRemoving(null); }} onConfirm={() => void remove()} busy={removeBusy}
        spec={{ title: t('live.meet.deleteConfirm'), body: t('live.meet.deleteBody'), danger: true, confirmLabel: t('common.delete') }}
      />
    </div>
  );
}
