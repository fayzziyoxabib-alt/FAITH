import { BarChart, Donut } from '@/components/ui/chart';
import { Greeting } from '@/components/ui/greeting';
import { Badge, Card, EmptyState, LinkButton, PageHeader, SectionTitle, StatCard } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { date, number, numberCompact } from '@/lib/format';
import { pageContext } from '@/lib/page';
import { Activity, CircleDollarSign, Clock, Crown, RotateCcw, Scale, Store, TriangleAlert, UserPlus, Users } from 'lucide-react';

type Money = { currency: string; amountMinor: string; count: number };
type Overview = {
  currency: string;
  inflow: (Money & { purpose: string })[];
  inflow30: (Money & { purpose: string })[];
  revenue: { stream: string; currency: string; amountMinor: string }[];
  trend: { day: string; currency: string; amount: string; count: number }[];
  recent: { id: string; purpose: string; provider: string; method: string | null; status: string; receipt: string | null; amountMinor: string; currency: string; at: string; payer: string }[];
  awaiting: Money[]; paymentFailures: number;
  gmv: { currency: string; amountMinor: string; orders: number }[];
  refunds: Money[]; simulated: Money[];
  users: number; newUsers: number; activeUsers: number; proUsers: number; activeSellers: number;
  trialBalance: { currency: string; debit: string; credit: string; balanced: boolean }[];
};

const sum = (rows: { amountMinor: string }[]) => rows.reduce((a, r) => a + BigInt(r.amountMinor), 0n);

/**
 * Staff overview: only money that really moved (receipts, transfers, crypto, payment partners).
 * What the development simulator made is shown apart, as test data.
 */
export default async function AdminOverview() {
  const { t, m, d, me, locale, status } = await pageContext();
  const name = me.profile?.displayName ?? me.email;
  if (!me.permissions.includes('admin.finance.read')) {
    return <PageHeader title={<Greeting name={name} />} description={t('admin.limited')} />;
  }
  const o = await api<Overview>('/admin/overview');
  const c = o.currency;
  const inflow = o.inflow.filter((x) => x.currency === c);
  const inflow30 = o.inflow30.filter((x) => x.currency === c);
  const trend = o.trend.filter((x) => x.currency === c).map((x) => ({
    label: date(x.day, locale, { day: 'numeric', month: 'short' }), value: Number(x.amount), display: `${m(x.amount, c)} · ${t('admin.money.payments', { count: x.count })}`,
  }));
  const streams = o.revenue.filter((r) => r.currency === c);
  const earned = sum(streams);
  const gmv = o.gmv.find((g) => g.currency === c);
  const refunds = o.refunds.find((r) => r.currency === c);
  const awaiting = o.awaiting.find((r) => r.currency === c);
  const balanced = o.trialBalance.every((b) => b.balanced);
  const purposes = ['ORDER', 'SUBSCRIPTION', 'CAMPUS_ACCESS', 'ADVERTISING', 'CAMPAIGN_FUNDING', 'APP_PURCHASE'];
  return (
    <>
      <PageHeader
        eyebrow={t('admin.console')}
        title={<Greeting name={name} />}
        description={t('admin.money.body')}
        actions={(
          <>
            <LinkButton href="/admin/payments" variant="secondary" size="sm">{t('admin.nav.payments')}</LinkButton>
            <LinkButton href="/admin/finance" size="sm" arrow>{t('admin.nav.finance')}</LinkButton>
          </>
        )}
      />
      {o.simulated.length > 0 && (
        <p className="card mb-4 flex flex-wrap items-center gap-2 p-3.5 text-sm text-muted" data-testid="simulated-note">
          <Badge tone="warning">{t('admin.money.test')}</Badge>
          {t('admin.money.simulated', { list: o.simulated.map((s) => `${m(s.amountMinor, s.currency)} (${number(s.count, locale)})`).join(', ') })}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={<CircleDollarSign size={17} strokeWidth={1.7} />} label={t('admin.money.inflow')} value={m(sum(inflow).toString(), c)} hint={t('admin.money.payments', { count: inflow.reduce((a, x) => a + x.count, 0) })} />
        <StatCard icon={<Activity size={17} strokeWidth={1.7} />} label={t('admin.money.inflow30')} value={m(sum(inflow30).toString(), c)} hint={t('admin.money.payments', { count: inflow30.reduce((a, x) => a + x.count, 0) })} />
        <StatCard icon={<Crown size={17} strokeWidth={1.7} />} label={t('admin.money.earned')} value={m(earned.toString(), c)} hint={t('admin.money.earnedHint')} />
        <StatCard icon={<Clock size={17} strokeWidth={1.7} />} label={t('admin.money.awaiting')} value={awaiting ? m(awaiting.amountMinor, c) : m('0', c)} hint={t('admin.money.receipts', { count: awaiting?.count ?? 0 })} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[1.55fr_1fr]">
        <Card className="lift p-5">
          <SectionTitle title={t('admin.money.trend')} action={<span className="font-display text-lg font-semibold tabular-nums">{m(sum(inflow30).toString(), c)}</span>} />
          {trend.length > 0
            ? <BarChart data={trend} title={t('admin.money.trend')} valueHeader={t('admin.money.inflow')} dateHeader={t('app.orders.date')} />
            : <p className="py-14 text-center text-sm text-muted">{t('admin.money.none')}</p>}
        </Card>
        <Card className="lift p-5">
          <SectionTitle title={t('admin.platformRevenue')} />
          {streams.length === 0
            ? <p className="py-14 text-center text-sm text-muted">{t('admin.money.none')}</p>
            : <Donut title={t('admin.platformRevenue')} total={numberCompact(Number(earned) / 100, locale)} totalLabel={c} rows={streams.map((r) => ({ label: t(`admin.money.streams.${r.stream}`), value: Number(r.amountMinor), display: m(r.amountMinor, r.currency) }))} />}
        </Card>
      </div>
      <Card className="mt-4 p-5">
        <SectionTitle title={t('admin.money.byPurpose')} />
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {purposes.map((p) => {
            const all = inflow.find((x) => x.purpose === p);
            const month = inflow30.find((x) => x.purpose === p);
            return (
              <li key={p} className="flex items-center justify-between gap-3 rounded-xl border border-line p-3 text-sm" data-testid={`purpose-${p}`}>
                <span>{t(`admin.money.purposes.${p}`)}<span className="block text-xs text-muted">{t('admin.money.payments', { count: all?.count ?? 0 })} · {t('admin.money.last30', { amount: m(month?.amountMinor ?? '0', c) })}</span></span>
                <span className="font-medium tabular-nums">{m(all?.amountMinor ?? '0', c)}</span>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card className="mt-4 p-5">
        <SectionTitle title={t('admin.money.recent')} action={<LinkButton href="/admin/payments" variant="ghost" size="sm">{t('admin.nav.payments')}</LinkButton>} />
        {o.recent.length === 0 ? <EmptyState title={t('admin.money.none')} /> : (
          <ul className="divide-y divide-line" data-testid="recent-payments">
            {o.recent.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">{p.payer}</span>
                  <span className="block text-xs text-muted">{t(`admin.money.purposes.${p.purpose}`)} · {t(`admin.money.channels.${p.method === 'crypto' ? 'crypto' : p.provider === 'receipt' || p.provider === 'transfer' ? p.provider : 'partner'}`)} · {d(p.at)}</span>
                </span>
                <span className="flex items-center gap-3">
                  <Badge tone={p.status === 'SUCCEEDED' ? 'positive' : p.status === 'FAILED' ? 'negative' : 'warning'}>{p.status === 'PENDING' && p.receipt === 'SUBMITTED' ? t('admin.money.checking') : status(p.status)}</Badge>
                  <span className="tabular-nums">{m(p.amountMinor, p.currency)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={<Store size={17} strokeWidth={1.7} />} label={t('admin.money.gmv')} value={m(gmv?.amountMinor ?? '0', c)} hint={t('admin.orders', { count: gmv?.orders ?? 0 })} />
        <StatCard icon={<RotateCcw size={17} strokeWidth={1.7} />} label={t('admin.refunds')} value={m(refunds?.amountMinor ?? '0', c)} hint={t('admin.orders', { count: refunds?.count ?? 0 })} />
        <StatCard icon={<TriangleAlert size={17} strokeWidth={1.7} />} label={t('admin.paymentFailures')} value={number(o.paymentFailures, locale)} />
        <StatCard icon={<Crown size={17} strokeWidth={1.7} />} label={t('admin.money.pro')} value={number(o.proUsers, locale)} />
        <StatCard icon={<Users size={17} strokeWidth={1.7} />} label={t('admin.nav.users')} value={number(o.users, locale)} />
        <StatCard icon={<UserPlus size={17} strokeWidth={1.7} />} label={t('admin.money.newUsers')} value={number(o.newUsers, locale)} />
        <StatCard icon={<Activity size={17} strokeWidth={1.7} />} label={t('admin.activeUsers')} value={number(o.activeUsers, locale)} hint={t('admin.money.sellers', { count: o.activeSellers })} />
        <Card className="lift min-w-0 p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <p className="text-[0.8125rem] text-muted">{t('admin.ledger')}</p>
            <span aria-hidden className="stat-icon shrink-0"><Scale size={17} strokeWidth={1.7} /></span>
          </div>
          <p className="mt-2 font-display text-[1.7rem] font-semibold tracking-tight">{balanced ? t('admin.balanced') : t('admin.unbalanced')}</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {o.trialBalance.map((b) => <li key={b.currency}><Badge tone={b.balanced ? 'positive' : 'negative'}>{b.currency}</Badge></li>)}
          </ul>
        </Card>
      </div>
    </>
  );
}
