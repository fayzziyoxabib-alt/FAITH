import { IssueAccount } from '@/components/admin/accounts';
import { IntlScope } from '@/components/auth/scope';
import { CopyLink } from '@/components/commerce/buy-link';
import { ActionButton, AutoForm } from '@/components/ui/client';
import { Badge, Card, EmptyState, LinkButton, PageHeader, SectionTitle, StatusBadge } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { pageContext } from '@/lib/page';
import { ORG_TYPES } from '@faith/config';
import { toMajorString } from '@faith/money';
import { notFound } from 'next/navigation';

type Row = {
  id: string; name: string; slug: string; type: string; status: string; city: string | null; phone: string | null; email: string | null; createdAt: string;
  accessPaidAt: string | null; accessToken: string | null; loginsDueAt: string | null; loginsIssuedAt: string | null; _count: { members: number }; owner: { email: string; name: string } | null;
};
type Queue = { prices: { currency: 'UZS' | 'USD'; prices: Record<string, string | null> }; items: Row[] };

const hoursLeft = (due: string) => Math.ceil((new Date(due).getTime() - Date.now()) / 3_600_000);

/** Every organization on its way into FAITH, those waiting for their logins first, and the joining fees. */
export default async function AdminCampuses() {
  const { t, d, me, status } = await pageContext();
  if (!me.permissions.includes('admin.accounts.issue')) notFound();
  const { prices, items } = await api<Queue>('/admin/campuses');
  return (
    <IntlScope ns={['admin', 'campus', 'app']}>
      <PageHeader title={t('admin.nav.campuses')} description={t('admin.campuses.body')} actions={<LinkButton href="/admin/verifications" variant="secondary" size="sm">{t('admin.nav.verifications')}</LinkButton>} />
      {items.length === 0 ? <EmptyState title={t('admin.queueEmpty')} /> : (
        <ul className="mb-10 space-y-3">
          {items.map((o) => {
            const waiting = !!o.accessPaidAt && !o.loginsIssuedAt;
            const left = waiting && o.loginsDueAt ? hoursLeft(o.loginsDueAt) : null;
            return (
              <li key={o.id} className="card flex flex-wrap items-center gap-4 p-4" data-testid="campus-row">
                <div className="min-w-0 flex-1 basis-64">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">{o.name} <StatusBadge status={o.status} label={status(o.status)} /></p>
                  <p className="mt-0.5 text-xs text-muted">{[t(`campus.org.types.${o.type}`), o.city, o.phone, o.email ?? o.owner?.email].filter(Boolean).join(' · ')}</p>
                  <p className="mt-0.5 text-xs text-subtle">{o.owner?.name} · {d(o.createdAt)}</p>
                </div>
                {o.loginsIssuedAt ? <Badge tone="positive">{t('admin.campuses.issued', { date: d(o.loginsIssuedAt) })}</Badge>
                  : left !== null ? <Badge tone={left <= 6 ? 'negative' : 'warning'}>{left > 0 ? t('admin.campuses.hoursLeft', { n: left }) : t('admin.campuses.overdue')}</Badge>
                  : o.status === 'VERIFIED' ? <Badge>{t('admin.campuses.unpaid')}</Badge> : null}
                <div className="flex flex-wrap items-center gap-2">
                  {o.accessToken && <CopyLink path={`/access/${o.accessToken}`} label={t('admin.campuses.copyLink')} copied={t('admin.accounts.copied')} />}
                  {o.status === 'VERIFIED' && !o.accessPaidAt && (
                    <ActionButton endpoint={`/admin/campuses/${o.id}/grant`} label={t('admin.campuses.grant')} confirm={{ title: t('admin.campuses.grant'), body: t('admin.campuses.grantBody', { name: o.name }) }} />
                  )}
                  {o.status === 'VERIFIED' && <IssueAccount roles={[]} orgs={[]} org={{ id: o.id, name: o.name }} label={t('admin.campuses.issue')} />}
                  <LinkButton href={`/app/campus/org/${o.id}`} variant="ghost" size="sm">{t('admin.campuses.open')}</LinkButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <SectionTitle title={t('admin.campuses.prices')} />
      <Card className="p-5">
        <p className="mb-4 text-sm text-muted">{t('admin.campuses.pricesBody')}</p>
        <AutoForm
          endpoint="/admin/campuses/prices" method="PUT" submitLabel={t('common.save')} success={t('common.saved')} columns={2} extra={{ currency: prices.currency, prices: {} }}
          fields={ORG_TYPES.map((k) => ({
            name: `prices.${k}`, label: `${t(`campus.org.types.${k}`)}, ${prices.currency}`, type: 'money' as const, currency: prices.currency,
            defaultValue: prices.prices[k] ? toMajorString(BigInt(prices.prices[k]), prices.currency) : '',
          }))}
        />
      </Card>
    </IntlScope>
  );
}
