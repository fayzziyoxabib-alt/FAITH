import { ActionButton, FormDialog } from '@/components/ui/client';
import { Badge, Card, DataTable, EmptyState, PageHeader, SectionTitle, StatusBadge, cx } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { api } from '@/lib/api';
import { pageContext } from '@/lib/page';
import { CreditCard, ExternalLink } from 'lucide-react';

type Account = { enabled: boolean; cardNumber?: string; cardHolder?: string; bankName?: string | null; note?: string | null };
type Receipt = {
  id: string; status: 'SUBMITTED' | 'APPROVED' | 'REJECTED'; reason: string | null; note: string | null; submittedAt: string; decidedAt: string | null; fileMime: string;
  /** "crypto" only on receipts from before 29 December 2026, with what the payer was asked to send, such as "9.69 USDT". */
  method?: 'card' | 'crypto'; quote?: string | null;
  payer: { email: string; displayName?: string; username?: string }; amountMinor: string; currency: string; paymentStatus: string; purpose: string;
  reference: string; titles: string[];
};

const TABS = ['SUBMITTED', 'APPROVED', 'REJECTED'] as const;
const masked = (n?: string) => (n ? `${n.slice(0, 4)} •••• •••• ${n.slice(-4)}` : '—');

/**
 * Payments to FAITH itself (Pro, courses sold through FAITH) while they go by card transfer:
 * the card buyers pay to, and the receipts staff confirm. Confirming settles the payment at once.
 */
export default async function AdminPayments({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.includes(sp.status as (typeof TABS)[number]) ? (sp.status as (typeof TABS)[number]) : 'SUBMITTED';
  const { t, m, d, me } = await pageContext();
  const founder = me.roles.includes('founder');
  const [account, receipts] = await Promise.all([
    api<Account>('/admin/payments/transfer-account'), api<Receipt[]>(`/admin/payments/receipts?status=${tab}`),
  ]);

  return (
    <>
      <PageHeader title={t('admin.nav.payments')} description={t('admin.pay.body')} />

      <Card className="mb-8 max-w-2xl p-5">
        <SectionTitle title={t('admin.pay.cardTitle')} />
        <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
          <CreditCard size={18} className="text-neon" />
          <span className="font-mono">{masked(account.cardNumber)}</span>
          <span>{account.cardHolder ?? ''}</span>
          {account.bankName && <span className="text-muted">{account.bankName}</span>}
          <Badge tone={account.enabled ? 'positive' : 'warning'}>{account.enabled ? t('admin.pay.on') : t('admin.pay.off')}</Badge>
        </div>
        {!account.enabled && <p className="mb-4 text-sm text-warning">{t('admin.pay.offNote')}</p>}
        {founder ? (
          <FormDialog
            trigger={account.cardNumber ? t('admin.pay.change') : t('admin.pay.set')} title={t('admin.pay.cardTitle')} description={t('admin.pay.cardBody')}
            endpoint="/admin/payments/transfer-account" method="PUT" submitLabel={t('admin.pay.save')} success={t('admin.pay.saved')}
            fields={[
              { name: 'cardNumber', label: t('admin.pay.cardNumber'), required: true, autoComplete: 'off', defaultValue: account.cardNumber ?? '', hint: t('admin.pay.cardNumberHint') },
              { name: 'cardHolder', label: t('admin.pay.cardHolder'), required: true, defaultValue: account.cardHolder ?? '' },
              { name: 'bankName', label: t('admin.pay.bankName'), defaultValue: account.bankName ?? '' },
              { name: 'note', label: t('admin.pay.note'), type: 'textarea', rows: 2, defaultValue: account.note ?? '', hint: t('admin.pay.noteHint') },
              { name: 'enabled', label: t('admin.pay.enabled'), type: 'checkbox', defaultValue: account.enabled },
              { name: 'confirm', label: t('admin.pay.confirm'), type: 'checkbox', required: true },
            ]}
          />
        ) : <p className="text-xs text-muted">{t('admin.pay.founderOnly')}</p>}
      </Card>

      <SectionTitle title={t('admin.pay.receipts')} />
      <nav aria-label={t('admin.pay.receipts')} className="mb-4 flex gap-1.5">
        {TABS.map((s) => (
          <Link key={s} href={`/admin/payments?status=${s}`} className={cx('rounded-full border px-3 py-1 text-sm', tab === s ? 'border-accent bg-accent-soft text-ink' : 'border-line text-muted hover:text-ink')}>
            {t(`admin.pay.tabs.${s}`)}
          </Link>
        ))}
      </nav>
      {receipts.length === 0 ? <EmptyState title={t('admin.queueEmpty')} /> : (
        <DataTable
          caption={t('admin.pay.receipts')} rows={receipts} rowKey={(r) => r.id}
          columns={[
            {
              header: t('admin.pay.reference'),
              cell: (r) => (
                <span>
                  <span className="font-mono text-xs">{r.reference}</span>
                  {r.method === 'crypto' && <Badge className="ms-2">{t('admin.pay.crypto')}</Badge>}
                  <span className="block text-xs text-muted">{r.titles.join(', ')}</span>
                </span>
              ),
            },
            { header: t('admin.pay.payer'), cell: (r) => <span><span className="font-medium">{r.payer.displayName ?? '—'}</span><span className="block font-mono text-xs text-muted">{r.payer.email}</span></span> },
            {
              header: t('admin.pay.amount'), align: 'end',
              cell: (r) => <span className="tabular-nums">{m(r.amountMinor, r.currency)}{r.quote && <span className="block text-xs text-muted">{t('admin.pay.expected', { quote: r.quote })}</span>}</span>,
            },
            { header: t('admin.pay.sent'), cell: (r) => <span className="text-xs">{d(r.submittedAt)}{r.note ? <span className="block text-muted">{r.note}</span> : null}</span> },
            {
              header: t('admin.pay.receipt'),
              cell: (r) => (
                <a href={`/api/v1/admin/payments/receipts/${r.id}/file`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-accent hover:underline"><ExternalLink size={12} />{t('admin.pay.open')}</a>
              ),
            },
            {
              header: '', align: 'end',
              cell: (r) => r.status === 'SUBMITTED' ? (
                <span className="flex justify-end gap-1.5">
                  <ActionButton
                    endpoint={`/admin/payments/receipts/${r.id}/decide`} body={{ approve: true }} variant="primary" label={t('admin.pay.approve')}
                    confirm={{
                      title: t('admin.pay.approve'),
                      body: r.method === 'crypto' && r.quote
                        ? t('admin.pay.approveCryptoBody', { quote: r.quote, reference: r.reference })
                        : t('admin.pay.approveBody', { amount: m(r.amountMinor, r.currency) }),
                    }}
                  />
                  <FormDialog
                    trigger={t('admin.pay.reject')} title={t('admin.pay.reject')} triggerVariant="secondary" endpoint={`/admin/payments/receipts/${r.id}/decide`}
                    extra={{ approve: false }} submitLabel={t('admin.pay.reject')}
                    fields={[{ name: 'reason', label: t('admin.pay.reason'), type: 'textarea', required: true, minLength: 3, hint: t('admin.pay.reasonHint') }]}
                  />
                </span>
              ) : <span className="text-xs"><StatusBadge status={r.status} label={t(`admin.pay.tabs.${r.status}`)} />{r.reason && <span className="mt-1 block text-muted">{r.reason}</span>}</span>,
            },
          ]}
        />
      )}
      <p className="mt-6 text-xs text-subtle">{t('admin.pay.legal')}</p>
    </>
  );
}
