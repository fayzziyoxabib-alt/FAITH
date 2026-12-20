'use client';

import { Modal, toast, useErrorMessage } from '@/components/ui/client';
import { Button, cx, fieldClass } from '@/components/ui/primitives';
import { useRouter } from '@/i18n/navigation';
import { clientApi } from '@/lib/client';
import { ORG_TYPES } from '@faith/config';
import { Copy, KeyRound, Loader2, UserPlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useState, type FormEvent } from 'react';

export type Issued = { name: string; username: string; password: string; mustChange: boolean };
type Kind = 'staff' | 'campus' | 'newCampus';

/** A login and its password, shown this once, ready to send to the person. */
function IssuedCard({ made, onDone }: { made: Issued; onDone: () => void }) {
  const t = useTranslations();
  const text = `FAITH\n${t('admin.accounts.username')}: ${made.username}\n${t('admin.accounts.password')}: ${made.password}\n${window.location.origin}/console`;
  return (
    <div className="space-y-4" data-testid="issued-login">
      <dl className="lq space-y-3 rounded-2xl p-4">
        <div><dt className="text-xs text-subtle">{t('admin.accounts.username')}</dt><dd className="font-mono text-lg">{made.username}</dd></div>
        <div><dt className="text-xs text-subtle">{t('admin.accounts.password')}</dt><dd className="font-mono text-lg break-all">{made.password}</dd></div>
      </dl>
      <p className="text-sm text-warning">{t('admin.accounts.once')}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void navigator.clipboard.writeText(text).then(() => toast.success(t('admin.accounts.copied')), () => {})}><Copy size={15} />{t('admin.accounts.copy')}</Button>
        <Button variant="secondary" onClick={onDone}>{t('common.done')}</Button>
      </div>
    </div>
  );
}

/**
 * The founder makes a login for someone: staff with their roles, or whoever runs a campus, be it
 * one that applied or a new one.
 */
export function IssueAccount({ roles, orgs, org, label }: { roles: { value: string; label: string }[]; orgs: { id: string; name: string }[]; org?: { id: string; name: string }; label?: string }) {
  const t = useTranslations();
  const id = useId();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>(org ? 'campus' : 'staff');
  const [made, setMade] = useState<Issued | null>(null);

  const close = () => { setOpen(false); setMade(null); router.refresh(); };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => String(f.get(k) ?? '').trim();
    setBusy(true);
    try {
      setMade(await clientApi<Issued>('/admin/accounts', {
        body: {
          name: s('name'), username: s('username'), password: s('password'), mustChange: f.get('mustChange') === 'on',
          roles: kind === 'staff' ? f.getAll('roles') : [],
          ...(kind === 'campus' ? { orgId: org?.id ?? s('orgId') } : {}),
          ...(kind === 'newCampus' ? { newOrg: { name: s('orgName'), type: s('orgType') } } : {}),
        },
      }));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} data-testid="issue-account"><UserPlus size={15} />{label ?? t('admin.accounts.new')}</Button>
      <Modal open={open} onOpenChange={(v) => (v ? setOpen(true) : close())} title={made ? t('admin.accounts.readyTitle', { name: made.name }) : org ? t('admin.accounts.forOrg', { name: org.name }) : t('admin.accounts.new')} description={made ? undefined : t('admin.accounts.newBody')}>
        {made ? <IssuedCard made={made} onDone={close} /> : (
          <form onSubmit={submit} className="space-y-4">
            {!org && (
              <div role="radiogroup" aria-label={t('admin.accounts.kind')} className="grid grid-cols-3 gap-1.5 rounded-2xl border border-line p-1.5">
                {(['staff', 'campus', 'newCampus'] as const).map((k) => (
                  <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={cx('rounded-xl px-2 py-2 text-xs font-medium transition-colors sm:text-sm', kind === k ? 'bg-neon text-black' : 'text-muted hover:text-ink')}>
                    {t(`admin.accounts.kinds.${k}`)}
                  </button>
                ))}
              </div>
            )}
            <div>
              <label htmlFor={`${id}-name`} className={fieldClass.label}>{t('admin.accounts.name')}</label>
              <input id={`${id}-name`} name="name" required minLength={2} maxLength={80} autoComplete="off" className={fieldClass.input} />
            </div>
            {kind === 'staff' && (
              <fieldset>
                <legend className={fieldClass.label}>{t('admin.staff.roles')}</legend>
                <div className="flex flex-wrap gap-2">
                  {roles.map((r) => (
                    <label key={r.value} className="flex items-center gap-2 rounded-xl border border-line-strong px-2.5 py-1.5 text-sm">
                      <input type="checkbox" name="roles" value={r.value} defaultChecked={r.value === 'support'} className="size-4 accent-[var(--accent)]" />{r.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {kind === 'campus' && !org && (
              <div>
                <label htmlFor={`${id}-org`} className={fieldClass.label}>{t('admin.accounts.org')}</label>
                <select id={`${id}-org`} name="orgId" required className={fieldClass.input}>
                  <option value="">{t('campus.apply.pick')}</option>
                  {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </div>
            )}
            {kind === 'newCampus' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${id}-orgName`} className={fieldClass.label}>{t('campus.org.name')}</label>
                  <input id={`${id}-orgName`} name="orgName" required maxLength={120} className={fieldClass.input} />
                </div>
                <div>
                  <label htmlFor={`${id}-orgType`} className={fieldClass.label}>{t('campus.org.type')}</label>
                  <select id={`${id}-orgType`} name="orgType" required defaultValue="UNIVERSITY" className={fieldClass.input}>
                    {ORG_TYPES.map((k) => <option key={k} value={k}>{t(`campus.org.types.${k}`)}</option>)}
                  </select>
                </div>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={`${id}-username`} className={fieldClass.label}>{t('admin.accounts.username')}</label>
                <input id={`${id}-username`} name="username" pattern="[a-z0-9_]{3,30}" autoComplete="off" autoCapitalize="none" className={fieldClass.input} />
                <p className="mt-1 text-xs text-muted">{t('admin.accounts.usernameHint')}</p>
              </div>
              <div>
                <label htmlFor={`${id}-password`} className={fieldClass.label}>{t('admin.accounts.password')}</label>
                <input id={`${id}-password`} name="password" minLength={10} maxLength={128} autoComplete="new-password" className={fieldClass.input} />
                <p className="mt-1 text-xs text-muted">{t('admin.accounts.passwordHint')}</p>
              </div>
            </div>
            <label className="flex items-start gap-2.5 text-sm">
              <input type="checkbox" name="mustChange" defaultChecked className="mt-0.5 size-4 accent-[var(--accent)]" />{t('admin.accounts.mustChange')}
            </label>
            <Button type="submit" size="lg" disabled={busy} data-testid="issue-submit">{busy && <Loader2 size={15} className="animate-spin" />}{t('admin.accounts.create')}</Button>
          </form>
        )}
      </Modal>
    </>
  );
}

/** A new password for a login the founder made. The old one stops working at once. */
export function ResetIssued({ userId, name }: { userId: string; name: string }) {
  const t = useTranslations();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [made, setMade] = useState<Issued | null>(null);
  const close = () => { setOpen(false); setMade(null); router.refresh(); };
  async function run() {
    setBusy(true);
    try {
      setMade(await clientApi<Issued>(`/admin/accounts/${userId}/reset-password`, { body: {} }));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}><KeyRound size={14} />{t('admin.accounts.reset')}</Button>
      <Modal open={open} onOpenChange={(v) => (v ? setOpen(true) : close())} title={t('admin.accounts.resetTitle', { name })} description={made ? undefined : t('admin.accounts.resetBody')}>
        {made ? <IssuedCard made={made} onDone={close} /> : <Button onClick={() => void run()} disabled={busy}>{busy && <Loader2 size={15} className="animate-spin" />}{t('admin.accounts.reset')}</Button>}
      </Modal>
    </>
  );
}
