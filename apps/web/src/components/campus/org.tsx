'use client';

import { toast, useErrorMessage } from '@/components/ui/client';
import { Button, cx, fieldClass } from '@/components/ui/primitives';
import { useRouter } from '@/i18n/navigation';
import { clientApi } from '@/lib/client';
import { ORG_TYPES } from '@faith/config';
import { Check, Copy, Loader2, Lock, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { ApplicationQuestions, DocumentsNeeded, readApplication } from './application';
import { useId, useState, type FormEvent, type ReactNode } from 'react';

const SOCIALS = ['telegram', 'instagram', 'youtube', 'linkedin', 'facebook', 'x'] as const;
const LOCKED = ['name', 'legalName', 'tin', 'licenseNumber'] as const;

export type OrgBrand = {
  id: string; name: string; type: string; status: string; legalName: string | null; tagline: string | null; about: string | null;
  email: string | null; phone: string | null; website: string | null; country: string | null; city: string | null; address: string | null;
  foundedYear: number | null; tin?: string | null; licenseNumber?: string | null; socials: Record<string, string | null> | null;
};

function useSubmit() {
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  return { busy, run };
}

function Text({ name, label, value, type = 'text', hint, locked, area, required, max }: {
  name: string; label: string; value?: string | number | null; type?: string; hint?: string; locked?: boolean; area?: boolean; required?: boolean; max?: number;
}) {
  const id = useId();
  return (
    <div className={cx(area && 'sm:col-span-2')}>
      <label htmlFor={id} className={cx(fieldClass.label, 'flex items-center gap-1.5')}>{label}{locked && <Lock size={11} className="text-subtle" />}</label>
      {area
        ? <textarea id={id} name={name} defaultValue={value ?? ''} rows={5} maxLength={max} readOnly={locked} className={fieldClass.input} />
        : <input id={id} name={name} type={type} defaultValue={value ?? ''} maxLength={max} readOnly={locked} required={required} aria-describedby={hint ? `${id}-hint` : undefined} className={cx(fieldClass.input, locked && 'opacity-70')} />}
      {hint && <p id={`${id}-hint`} className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/**
 * Everything the organization shows about itself. A cleared field is sent empty, so it really
 * clears. Once FAITH has verified the organization (or is checking it), its name and legal
 * identity are fixed: changing them goes through support.
 */
export function OrgBrandForm({ org, create }: { org?: OrgBrand; create?: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const { busy, run } = useSubmit();
  const frozen = !!org && (org.status === 'VERIFIED' || org.status === 'PENDING');
  const [type, setType] = useState(org?.type ?? 'UNIVERSITY');

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const s = (k: string) => String(f.get(k) ?? '').trim();
    const body: Record<string, unknown> = {
      tagline: s('tagline'), about: s('about'), email: s('email'), phone: s('phone'), website: s('website'),
      country: s('country'), city: s('city'), address: s('address'),
      foundedYear: s('foundedYear') ? Number(s('foundedYear')) : null,
      socials: Object.fromEntries(SOCIALS.map((k) => [k, s(`social_${k}`)])),
    };
    if (create) {
      const answers = readApplication(type, f);
      Object.assign(body, { type, name: s('name') }, answers.columns, { details: answers.details });
    } else if (!frozen) for (const k of LOCKED) body[k] = s(k);
    void run(async () => {
      if (create) {
        const made = await clientApi<{ id: string }>('/orgs', { body });
        toast.success(t('campus.org.created'));
        router.push(`/app/campus/org/${made.id}/verify`);
        return;
      }
      await clientApi(`/orgs/${org!.id}`, { method: 'PATCH', body });
      toast.success(t('campus.org.saved'));
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="space-y-6" data-testid="org-form">
      {create && (
        <fieldset>
          <legend className={fieldClass.label}>{t('campus.org.type')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {ORG_TYPES.map((k) => (
              <label key={k} className={cx('flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-sm', type === k ? 'border-accent bg-accent-soft' : 'border-line hover:border-line-strong')}>
                <input type="radio" name="type" value={k} checked={type === k} onChange={() => setType(k)} className="mt-0.5 size-4 accent-[var(--accent)]" />
                <span><span className="font-medium">{t(`campus.org.types.${k}`)}</span><span className="block text-xs text-muted">{t(`campus.org.typeHints.${k}`)}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {create && (
        <section key={`docs-${type}`} className="lq animate-rise rounded-2xl p-4" data-testid="application-docs">
          <h3 className="mb-2 font-sans text-sm font-semibold">{t('campus.apply.prepare')}</h3>
          <DocumentsNeeded type={type} />
        </section>
      )}
      <section className="grid gap-4 sm:grid-cols-2" data-kind={create ? type : undefined}>
        <h3 className="font-sans text-sm font-semibold sm:col-span-2">{create ? t('campus.apply.title') : t('campus.org.identity')}</h3>
        <Text name="name" label={t('campus.org.name')} value={org?.name} locked={frozen} required max={120} />
        {create ? <ApplicationQuestions key={type} type={type} values={{}} /> : <>
        <Text name="legalName" label={t('campus.org.legalName')} value={org?.legalName} locked={frozen} max={200} hint={t('campus.org.legalNameHint')} />
        <Text name="tin" label={t('campus.org.tin')} value={org?.tin} locked={frozen} max={14} hint={t('campus.org.tinHint')} />
        <Text name="licenseNumber" label={t('campus.org.licenseNumber')} value={org?.licenseNumber} locked={frozen} max={80} hint={t('campus.org.licenseHint')} /></>}
        <Text name="foundedYear" label={t('campus.org.foundedYear')} value={org?.foundedYear} type="number" />
        {frozen && <p className="flex items-center gap-1.5 text-xs text-muted sm:col-span-2"><Lock size={12} />{t('campus.org.lockedNote')}</p>}
      </section>
      <section className="grid gap-4 sm:grid-cols-2">
        <h3 className="font-sans text-sm font-semibold sm:col-span-2">{t('campus.org.brand')}</h3>
        <Text name="tagline" label={t('campus.org.tagline')} value={org?.tagline} max={160} />
        <Text name="website" label={t('campus.org.website')} value={org?.website} type="url" hint={t('campus.org.websiteHint')} />
        <Text name="about" label={t('campus.org.about')} value={org?.about} area max={4000} />
      </section>
      <section className="grid gap-4 sm:grid-cols-2">
        <h3 className="font-sans text-sm font-semibold sm:col-span-2">{t('campus.org.contacts')}</h3>
        <Text name="email" label={t('campus.org.email')} value={org?.email} type="email" />
        <Text name="phone" label={t('campus.org.phone')} value={org?.phone} type="tel" hint={t('campus.org.phoneHint')} />
        <Text name="country" label={t('campus.org.country')} value={org?.country} max={60} />
        <Text name="city" label={t('campus.org.city')} value={org?.city} max={80} />
        <Text name="address" label={t('campus.org.address')} value={org?.address} max={300} />
      </section>
      <section className="grid gap-4 sm:grid-cols-2">
        <h3 className="font-sans text-sm font-semibold sm:col-span-2">{t('campus.org.socials')}</h3>
        {SOCIALS.map((k) => <Text key={k} name={`social_${k}`} label={t(`campus.org.social.${k}`)} value={org?.socials?.[k]} max={200} />)}
      </section>
      <Button type="submit" size="lg" disabled={busy} data-testid="org-save">{busy && <Loader2 size={15} className="animate-spin" />}{create ? t('campus.org.create') : t('campus.org.save')}</Button>
    </form>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button size="sm" variant="ghost" aria-label={label} onClick={() => { void navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }}>
      {done ? <Check size={14} /> : <Copy size={14} />}
    </Button>
  );
}

/** Proving the organization owns its web domain: a DNS TXT record FAITH looks up. */
export function DomainPanel({ orgId, domain, token, verifiedAt }: { orgId: string; domain: string | null; token: string | null; verifiedAt: string | null }) {
  const t = useTranslations();
  const id = useId();
  const router = useRouter();
  const { busy, run } = useSubmit();
  const [result, setResult] = useState<{ verified: boolean; expected?: string; seen?: string[] } | null>(null);

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const value = String(new FormData(e.currentTarget).get('domain') ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    void run(async () => {
      await clientApi(`/orgs/${orgId}/domain`, { method: 'PUT', body: { domain: value } });
      setResult(null);
      router.refresh();
    });
  }

  function check() {
    void run(async () => {
      const r = await clientApi<{ verified: boolean; expected?: string; seen?: string[] }>(`/orgs/${orgId}/domain/check`, { body: {} });
      setResult(r);
      if (r.verified) {
        toast.success(t('campus.org.domainVerified'));
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-3">
      <form onSubmit={save} className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <label htmlFor={id} className={fieldClass.label}>{t('campus.org.domain')}</label>
          <input id={id} name="domain" defaultValue={domain ?? ''} placeholder="tsue.uz" required className={fieldClass.input} />
        </div>
        <Button type="submit" variant="secondary" disabled={busy}>{t('campus.org.domainSave')}</Button>
      </form>
      {domain && verifiedAt && <p className="flex items-center gap-1.5 text-sm text-positive"><ShieldCheck size={15} />{t('campus.org.domainOk', { domain })}</p>}
      {domain && !verifiedAt && token && (
        <div className="rounded-xl border border-line p-3 text-sm">
          <p>{t('campus.org.domainSteps', { domain })}</p>
          <p className="mt-2 flex items-center gap-1 rounded-lg bg-surface-2 px-2.5 py-1.5 font-mono text-xs break-all">
            <span className="flex-1">{token}</span><CopyButton value={token} label={t('campus.org.copy')} />
          </p>
          <p className="mt-2 text-xs text-muted">{t('campus.org.domainWait')}</p>
          <Button size="sm" className="mt-3" onClick={check} disabled={busy}>{busy && <Loader2 size={14} className="animate-spin" />}{t('campus.org.domainCheck')}</Button>
          {result && !result.verified && <p className="mt-2 text-xs text-negative">{t('campus.org.domainNotYet')}</p>}
        </div>
      )}
    </div>
  );
}

/** The code students type to join. Rotating it stops the old one; turning it off stops joining. */
export function JoinCodePanel({ orgId, code }: { orgId: string; code: string | null }) {
  const t = useTranslations();
  const router = useRouter();
  const { busy, run } = useSubmit();
  const send = (off: boolean) => run(async () => {
    await clientApi(`/orgs/${orgId}/join-code`, { body: { off } });
    router.refresh();
  });
  return (
    <div className="space-y-3">
      {code ? (
        <p className="flex items-center gap-2">
          <span className="rounded-xl border border-line-strong bg-surface-2 px-4 py-2 font-mono text-lg tracking-widest" data-testid="join-code">{code}</span>
          <CopyButton value={code} label={t('campus.org.copy')} />
        </p>
      ) : <p className="text-sm text-muted">{t('campus.org.joinOff')}</p>}
      <p className="text-xs text-muted">{t('campus.org.joinHint')}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => send(false)} disabled={busy}><RefreshCw size={14} />{code ? t('campus.org.joinRotate') : t('campus.org.joinOn')}</Button>
        {code && <Button size="sm" variant="ghost" onClick={() => send(true)} disabled={busy}>{t('campus.org.joinDisable')}</Button>}
      </div>
    </div>
  );
}

/** A student (or anyone) joins their university with its code. */
export function JoinForm() {
  const t = useTranslations();
  const id = useId();
  const router = useRouter();
  const { busy, run } = useSubmit();
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code') ?? '').trim().toUpperCase();
    void run(async () => {
      const r = await clientApi<{ name: string }>('/orgs/join', { body: { code } });
      toast.success(t('campus.org.joined', { name: r.name }));
      router.refresh();
    });
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <div className="min-w-48 flex-1">
        <label htmlFor={id} className={fieldClass.label}>{t('campus.org.joinCode')}</label>
        <input id={id} name="code" required minLength={6} maxLength={16} placeholder="ABCD-EFGH" autoCapitalize="characters" spellCheck={false} className={cx(fieldClass.input, 'font-mono uppercase tracking-widest')} data-testid="join-input" />
      </div>
      <Button type="submit" disabled={busy}>{busy && <Loader2 size={14} className="animate-spin" />}{t('campus.org.join')}</Button>
    </form>
  );
}

const MEMBER_ROLES = ['ADMIN', 'MANAGER', 'TEACHER', 'MEMBER', 'STUDENT'] as const;

/** A manager changes someone's role in the organization. The owner's role stays. */
export function MemberRoleSelect({ orgId, userId, role, label }: { orgId: string; userId: string; role: string; label: string }) {
  const t = useTranslations();
  const router = useRouter();
  const { busy, run } = useSubmit();
  if (role === 'OWNER') return <span className="text-sm">{t('campus.org.roles.OWNER')}</span>;
  return (
    <select
      aria-label={label} defaultValue={role} disabled={busy} className={cx(fieldClass.input, 'w-auto py-1 text-sm')}
      onChange={(e) => { const next = e.target.value; void run(async () => { await clientApi(`/orgs/${orgId}/members/${userId}`, { method: 'PATCH', body: { role: next } }); router.refresh(); }); }}
    >
      {MEMBER_ROLES.map((r) => <option key={r} value={r}>{t(`campus.org.roles.${r}`)}</option>)}
    </select>
  );
}

/** Moves the person out of the organization (their own account stays theirs). */
export function RemoveMemberButton({ orgId, userId, name }: { orgId: string; userId: string; name: string }) {
  const t = useTranslations();
  const router = useRouter();
  const { busy, run } = useSubmit();
  return (
    <Button
      size="sm" variant="ghost" aria-label={t('campus.org.removeMember', { name })} disabled={busy}
      onClick={() => { if (window.confirm(t('campus.org.removeConfirm', { name }))) void run(async () => { await clientApi(`/orgs/${orgId}/members/${userId}`, { method: 'DELETE' }); router.refresh(); }); }}
    >
      <Trash2 size={14} />
    </Button>
  );
}

const ENTRY_STATUSES = ['SUBMITTED', 'ACCEPTED', 'WAITLISTED', 'REJECTED'] as const;

/** One application: accept, waitlist or reject it; in a competition, a score and a place too. */
export function EntryDecision({ id, status, score, rank, note, competition }: { id: string; status: string; score: number | null; rank: number | null; note: string | null; competition: boolean }) {
  const t = useTranslations();
  const router = useRouter();
  const { busy, run } = useSubmit();
  const [open, setOpen] = useState(false);
  if (status === 'WITHDRAWN') return <span className="text-xs text-subtle">{t('campus.entries.statuses.WITHDRAWN')}</span>;

  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => (String(f.get(k) ?? '').trim() === '' ? null : Number(f.get(k)));
    void run(async () => {
      await clientApi(`/org-entries/${id}`, {
        method: 'PATCH',
        body: { status: String(f.get('status')), note: String(f.get('note') ?? '').trim() || undefined, ...(competition ? { score: num('score'), rank: num('rank') } : {}) },
      });
      setOpen(false);
      router.refresh();
    });
  }

  if (!open) return <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>{t('campus.entries.decide')}</Button>;
  return (
    <form onSubmit={save} className="flex flex-wrap items-end gap-2">
      <select name="status" aria-label={t('campus.entries.status')} defaultValue={status} className={cx(fieldClass.input, 'w-auto py-1 text-sm')}>
        {ENTRY_STATUSES.map((s) => <option key={s} value={s}>{t(`campus.entries.statuses.${s}`)}</option>)}
      </select>
      {competition && (
        <>
          <input name="score" type="number" min={0} aria-label={t('campus.entries.score')} placeholder={t('campus.entries.score')} defaultValue={score ?? ''} className={cx(fieldClass.input, 'w-20 py-1 text-sm')} />
          <input name="rank" type="number" min={1} aria-label={t('campus.entries.rank')} placeholder={t('campus.entries.rank')} defaultValue={rank ?? ''} className={cx(fieldClass.input, 'w-20 py-1 text-sm')} />
        </>
      )}
      <input name="note" aria-label={t('campus.entries.note')} placeholder={t('campus.entries.note')} defaultValue={note ?? ''} maxLength={1000} className={cx(fieldClass.input, 'w-40 py-1 text-sm')} />
      <Button type="submit" size="sm" disabled={busy}>{t('campus.entries.save')}</Button>
      <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>{t('campus.entries.cancel')}</Button>
    </form>
  );
}

/** A creator puts a course under their organization; free for its members if they choose. */
export function CourseOrgForm({ courseId, orgs, current, membersFree }: { courseId: string; orgs: { id: string; name: string }[]; current: string | null; membersFree: boolean }) {
  const t = useTranslations();
  const id = useId();
  const router = useRouter();
  const { busy, run } = useSubmit();
  const [org, setOrg] = useState(current ?? '');
  const [free, setFree] = useState(membersFree);
  function save(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      await clientApi(`/creator/courses/${courseId}/org`, { method: 'PUT', body: { orgId: org || null, membersFree: !!org && free } });
      toast.success(t('campus.courseOrg.saved'));
      router.refresh();
    });
  }
  if (!orgs.length) return <p className="text-sm text-muted">{t('campus.courseOrg.none')}</p>;
  return (
    <form onSubmit={save} className="space-y-3">
      <div className="max-w-sm">
        <label htmlFor={id} className={fieldClass.label}>{t('campus.courseOrg.org')}</label>
        <select id={id} value={org} onChange={(e) => setOrg(e.target.value)} className={fieldClass.input}>
          <option value="">{t('campus.courseOrg.noOrg')}</option>
          {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </div>
      {org && (
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} className="mt-0.5 size-4 accent-[var(--accent)]" />
          <span>{t('campus.courseOrg.membersFree')}<span className="block text-xs text-muted">{t('campus.courseOrg.membersFreeHint')}</span></span>
        </label>
      )}
      <Button type="submit" size="sm" disabled={busy}>{t('campus.courseOrg.save')}</Button>
    </form>
  );
}

/** A small labelled block for settings pages. */
export function Panel({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="font-sans text-base font-semibold">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
      </div>
      {children}
    </section>
  );
}
