import { ActionButton } from '@/components/ui/client';
import { Card, LinkButton, SectionTitle, cx } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { pageContext } from '@/lib/page';
import { Check } from 'lucide-react';
import type { ReactNode } from 'react';

type Access = {
  status: string; campus: boolean; fee: { amountMinor: string; currency: string } | null; paidAt: string | null; token: string | null; dueAt: string | null; issuedAt: string | null;
  payment: { href: string; receipt: { status: string; reason: string | null } | null } | null;
};

/**
 * The organization's way into FAITH as four steps: application, fee, admin app, logins. Shown
 * until the logins are handed over; an organization with nothing to pay skips it.
 */
export async function AccessSteps({ orgId }: { orgId: string }) {
  const { t, m, d, inApp } = await pageContext();
  const a = await api<Access>(`/orgs/${orgId}/access`);
  if (a.issuedAt || (!a.fee && !a.token)) return null;
  // The fee is not paid, or asked for, inside the phone apps.
  if (inApp && a.fee && !a.paidAt) return null;
  const verified = a.status === 'VERIFIED';
  const receipt = a.payment?.receipt?.status;
  const steps: { title: string; body: string; done: boolean; action?: ReactNode }[] = [
    { title: t('campus.access.step1'), body: t('campus.access.step1Body'), done: verified },
    {
      title: t('campus.access.step2'), done: !!a.paidAt,
      body: a.paidAt ? t('campus.access.paid', { date: d(a.paidAt) }) : receipt === 'SUBMITTED' ? t('campus.access.receiptSent')
        : receipt === 'REJECTED' ? t('campus.access.receiptRejected', { note: a.payment?.receipt?.reason ?? '—' })
        : a.fee ? t('campus.access.fee', { amount: m(a.fee.amountMinor, a.fee.currency) }) : '',
      action: !verified || a.paidAt || receipt === 'SUBMITTED' ? null
        : a.payment ? <LinkButton href={a.payment.href} size="sm" arrow>{t('campus.access.pay')}</LinkButton>
        : <ActionButton endpoint={`/orgs/${orgId}/access/checkout`} label={t('campus.access.pay')} variant="primary" followPayment idempotent />,
    },
    {
      title: t('campus.access.step3'), body: t('campus.access.step3Body'), done: false,
      action: a.token ? <LinkButton href={`/access/${a.token}`} size="sm" arrow>{t('campus.access.openLink')}</LinkButton> : null,
    },
    { title: t('campus.access.step4'), body: a.dueAt ? t('campus.access.due', { date: d(a.dueAt) }) : t('campus.access.step4Body'), done: !!a.issuedAt },
  ];
  const current = steps.findIndex((s) => !s.done);
  return (
    <Card className="mb-8 p-5 sm:p-6" data-testid="access-steps">
      <SectionTitle title={t('campus.access.title')} />
      <ol className="grid gap-3 md:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title} aria-current={i === current ? 'step' : undefined} className={cx('flex flex-col rounded-2xl border p-4', s.done ? 'border-positive/35' : i === current ? 'border-accent bg-accent-soft' : 'border-line opacity-70')}>
            <span className={cx('grid size-7 place-items-center rounded-full text-xs font-semibold', s.done ? 'bg-neon text-black' : 'bg-surface-3 text-ink')}>{s.done ? <Check size={15} /> : i + 1}</span>
            <span className="mt-3 text-sm font-semibold">{s.title}</span>
            <span className="mt-1 text-xs text-muted">{s.body}</span>
            {s.action && <span className="mt-auto pt-3">{s.action}</span>}
          </li>
        ))}
      </ol>
    </Card>
  );
}
