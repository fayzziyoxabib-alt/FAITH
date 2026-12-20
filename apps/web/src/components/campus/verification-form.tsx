'use client';

import { toast, useErrorMessage } from '@/components/ui/client';
import { Button, cx, fieldClass } from '@/components/ui/primitives';
import { useRouter } from '@/i18n/navigation';
import { clientApi, uploadFile } from '@/lib/client';
import { CheckCircle2, FileUp, Loader2, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';
import { ApplicationQuestions, applicationOf, readApplication } from './application';

type Mode = 'IDENTITY' | 'ORGANIZATION';
type Slot = { group: string; kinds: readonly string[]; required: boolean };
type Doc = { kind: string; uploadId: string; name: string };

/** What a person sends to prove who they are. An organization's documents depend on its kind (ORG_APPLICATION). */
const IDENTITY_SLOTS: readonly Slot[] = [
  { group: 'id', kinds: ['passport', 'id_card'], required: true },
  { group: 'selfie', kinds: ['selfie'], required: true },
];

const ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf,.png,.jpg,.jpeg,.webp,.pdf';

/**
 * Documents for verification. Files go to private storage (never a public address), then the
 * request carries what the documents say, so automatic checks can compare the two.
 */
export function VerificationForm({ mode, orgId, orgType = 'BUSINESS', defaults = {} }: { mode: Mode; orgId?: string; orgType?: string; defaults?: Record<string, string | null | undefined> }) {
  const t = useTranslations();
  const id = useId();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const slots: readonly Slot[] = mode === 'IDENTITY' ? IDENTITY_SLOTS : applicationOf(orgType)?.documents ?? [];
  const [kinds, setKinds] = useState<Record<string, string>>(() => Object.fromEntries(slots.map((s) => [s.group, s.kinds[0]!])));
  const [docs, setDocs] = useState<Record<string, Doc | null>>({});
  const [uploading, setUploading] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function pick(slot: Slot, file: File | undefined) {
    if (!file) return;
    setUploading(slot.group);
    try {
      const up = await uploadFile(file, 'verification');
      setDocs((d) => ({ ...d, [slot.group]: { kind: kinds[slot.group]!, uploadId: up.id, name: file.name } }));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setUploading(null);
    }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const missing = slots.filter((s) => s.required && !docs[s.group]);
    if (missing.length) return void toast.error(t('campus.verify.missingDocs'));
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim() || undefined;
    const details = mode === 'IDENTITY'
      ? { fullName: text('fullName'), birthDate: text('birthDate'), documentNumber: text('documentNumber')?.toUpperCase(), pinfl: text('pinfl'), documentExpiry: text('documentExpiry') }
      : { signerName: text('signerName'), signerPosition: text('signerPosition') };
    const answers = mode === 'ORGANIZATION' ? readApplication(orgType, f) : null;
    const documents = slots.flatMap((s) => {
      const d = docs[s.group];
      return d ? [{ kind: kinds[s.group] ?? d.kind, uploadId: d.uploadId }] : [];
    });
    setBusy(true);
    try {
      await clientApi('/verifications', { body: { kind: mode, orgId, note: text('note'), details: { ...details, ...answers?.columns }, application: answers?.details, documents } });
      setDone(true);
      toast.success(t('campus.verify.sent'));
      router.refresh();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div role="status" className="rounded-2xl border border-line p-5">
        <p className="flex items-center gap-2 font-medium text-positive"><CheckCircle2 size={18} />{t('campus.verify.sentTitle')}</p>
        <p className="mt-1 text-sm text-muted">{t('campus.verify.sentBody')}</p>
      </div>
    );
  }

  const field = (name: string, label: string, opts: { type?: string; required?: boolean; hint?: string; placeholder?: string; maxLength?: number; inputMode?: 'numeric' } = {}) => (
    <div>
      <label htmlFor={`${id}-${name}`} className={fieldClass.label}>{label}{opts.required && ' *'}</label>
      <input
        id={`${id}-${name}`} name={name} type={opts.type ?? 'text'} required={opts.required} defaultValue={defaults[name] ?? undefined}
        placeholder={opts.placeholder} maxLength={opts.maxLength ?? 200} inputMode={opts.inputMode} className={fieldClass.input}
      />
      {opts.hint && <p className="mt-1 text-xs text-muted">{opts.hint}</p>}
    </div>
  );

  return (
    <form onSubmit={submit} className="space-y-6">
      <section>
        <h3 className="text-sm font-semibold">{t('campus.verify.detailsTitle')}</h3>
        <p className="mt-1 text-sm text-muted">{t('campus.verify.detailsBody')}</p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2">
          {mode === 'IDENTITY' ? (
            <>
              {field('fullName', t('campus.verify.fullName'), { required: true, hint: t('campus.verify.fullNameHint') })}
              {field('birthDate', t('campus.verify.birthDate'), { type: 'date', required: true })}
              {field('documentNumber', t('campus.verify.documentNumber'), { required: true, placeholder: 'AA1234567', maxLength: 20 })}
              {field('documentExpiry', t('campus.verify.documentExpiry'), { type: 'date' })}
              {field('pinfl', t('campus.verify.pinfl'), { inputMode: 'numeric', maxLength: 14, hint: t('campus.verify.pinflHint') })}
            </>
          ) : (
            <>
              <ApplicationQuestions type={orgType} values={defaults} />
              {field('signerName', t('campus.verify.signerName'))}
              {field('signerPosition', t('campus.verify.signerPosition'))}
            </>
          )}
        </div>
      </section>

      <section>
        <h3 className="text-sm font-semibold">{t('campus.verify.docsTitle')}</h3>
        <p className="mt-1 text-sm text-muted">{mode === 'IDENTITY' ? t('campus.verify.docsBodyPerson') : t('campus.verify.docsBodyOrg')}</p>
        <ul className="mt-3 space-y-3">
          {slots.map((s) => {
            const doc = docs[s.group];
            return (
              <li key={s.group} className="rounded-2xl border border-line p-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  {s.kinds.length > 1 ? (
                    <select
                      aria-label={t('campus.verify.docKind')} value={kinds[s.group]} className={cx(fieldClass.input, 'w-auto')}
                      onChange={(e) => setKinds((k) => ({ ...k, [s.group]: e.target.value }))}
                    >
                      {s.kinds.map((k) => <option key={k} value={k}>{t(`campus.verify.kinds.${k}`)}</option>)}
                    </select>
                  ) : <span className="text-sm font-medium">{t(`campus.verify.kinds.${s.kinds[0]}`)}</span>}
                  <span className="text-xs text-subtle">{s.required ? t('campus.verify.required') : t('campus.verify.optional')}</span>
                </div>
                {s.group === 'selfie' && <p className="mt-1.5 text-xs text-muted">{t('campus.verify.selfieHint')}</p>}
                <label htmlFor={`${id}-file-${s.group}`} className="mt-2.5 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong p-4 text-sm text-muted transition-colors hover:border-accent hover:text-ink">
                  {uploading === s.group ? <Loader2 size={17} className="animate-spin" /> : doc ? <CheckCircle2 size={17} className="text-positive" /> : <FileUp size={17} />}
                  <span className="truncate">{doc ? doc.name : t('campus.verify.choose')}</span>
                </label>
                <input
                  id={`${id}-file-${s.group}`} type="file" accept={ACCEPT} className="sr-only" disabled={uploading !== null}
                  data-testid={`doc-${s.group}`} onChange={(e) => { void pick(s, e.target.files?.[0]); e.target.value = ''; }}
                />
              </li>
            );
          })}
        </ul>
        <p className="mt-2 flex items-start gap-1.5 text-xs text-subtle"><ShieldCheck size={14} className="mt-px shrink-0" />{t('campus.verify.privacy')}</p>
      </section>

      <div>
        <label htmlFor={`${id}-note`} className={fieldClass.label}>{t('campus.verify.note')}</label>
        <textarea id={`${id}-note`} name="note" rows={3} maxLength={2000} className={fieldClass.input} />
      </div>
      <Button type="submit" size="lg" disabled={busy || uploading !== null} data-testid="verification-send">
        {busy && <Loader2 size={15} className="animate-spin" />}{t('campus.verify.send')}
      </Button>
    </form>
  );
}
