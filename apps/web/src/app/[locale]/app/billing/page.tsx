import type { LinkedCard } from '@/components/billing/cards';
import { ProCheckout } from '@/components/billing/pro-checkout';
import { CardWallet } from '@/components/billing/wallet';
import { PaymentMarks } from '@/components/payments/marks';
import { ActionButton } from '@/components/ui/client';
import { BADGE_KINDS } from '@faith/config';
import { Badge, Card, PageHeader, SectionTitle, SimulatedNotice, StatusBadge } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { pageContext } from '@/lib/page';

type Plan = { key: string; name: string; monthlyMinor: string | null; yearlyMinor: string | null; currency: string; features: { featureKey: string; limit: number | null }[] };
type State = {
  plan: Plan | null;
  subscription: { status: string; interval: string; currentPeriodEnd: string; cancelAtPeriodEnd: boolean; badgeKind: string | null } | null;
  quote: { currency: string; startsAt: string; offers: { interval: 'MONTHLY' | 'YEARLY'; intro: boolean; todayMinor: string; listMinor: string; nextMinor: string; nextAt: string; offPct: number }[] } | null;
  next: { amountMinor: string | null; currency: string; at: string } | null;
  history: { id: string; status: string; interval: string; priceMinor: string; currency: string; createdAt: string; plan: { name: string } }[];
  payments: { active: string; providers: { name: string; live: boolean; label: string }[] };
};

export default async function BillingPage() {
  const { t, m, d, status } = await pageContext();
  const [state, plans, cards] = await Promise.all([api<State>('/billing/state'), api<Plan[]>('/billing/plans'), api<LinkedCard[]>('/billing/cards')]);
  const pro = plans.find((p) => p.key === 'pro');
  const sub = state.subscription;
  const simulated = !state.payments.providers.some((p) => p.name === state.payments.active && p.live);
  // Paid by transfer to FAITH's card: there is no card to link, so the wallet shows only cards linked before.
  const transfer = state.payments.active === 'transfer';
  // Prices as the server set them for this person: the first-month offer only if they never had Pro.
  const q = state.quote;
  const offers = (q?.offers ?? []).map((o) => ({
    interval: o.interval, primary: o.interval === 'MONTHLY', label: t(`app.billing.intervals.${o.interval}`), price: m(o.todayMinor, q!.currency),
    was: o.intro || o.offPct > 0 ? m(o.listMinor, q!.currency) : undefined,
    badge: o.intro ? t('pricing.newUser') : o.offPct > 0 ? t('pricing.off', { pct: o.offPct }) : undefined,
    note: o.intro ? t('pricing.monthlyNote', { intro: m(o.todayMinor, q!.currency), price: m(o.nextMinor, q!.currency) }) : o.interval === 'YEARLY' ? t('pricing.yearlyNote') : undefined,
    next: t('app.billing.nextLabel', { price: m(o.nextMinor, q!.currency), date: d(o.nextAt) }),
  }));
  return (
    <>
      <PageHeader title={t('nav.billing')} description={t('app.billing.body')} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <SectionTitle title={t('app.billing.current')} />
          <p className="font-display text-2xl font-semibold" data-testid="current-plan">{t(`app.plans.${state.plan?.key ?? 'free'}`)}</p>
          {sub && (
            <p className="mt-2 text-sm text-muted">
              {sub.cancelAtPeriodEnd ? t('app.billing.endsOn', { date: d(sub.currentPeriodEnd) }) : t('app.billing.renewsOn', { date: d(sub.currentPeriodEnd) })}
            </p>
          )}
          {state.next?.amountMinor && (
            <p className="mt-1 text-sm font-medium" data-testid="next-due">{t('app.billing.nextLabel', { price: m(state.next.amountMinor, state.next.currency), date: d(state.next.at) })}</p>
          )}
          {sub && (
            <div className="mt-4">
              {sub.cancelAtPeriodEnd
                ? <ActionButton endpoint="/billing/resume" label={t('app.billing.resume')} />
                : <ActionButton endpoint="/billing/cancel" label={t('app.billing.cancel')} confirm={{ title: t('app.billing.cancelConfirm'), body: t('app.billing.cancelBody', { date: d(sub.currentPeriodEnd) }), danger: true }} />}
            </div>
          )}
        </Card>
        {pro && (
          <Card className="p-5 lg:col-span-2">
            <SectionTitle title={sub ? t('app.billing.payAhead') : t('app.billing.upgrade')} />
            {sub && <p className="mb-4 text-sm text-muted">{t('app.billing.payAheadBody')}</p>}
            {!sub && <ul className="mb-4 grid gap-1 text-sm text-muted sm:grid-cols-2">
              {pro.features.filter((f) => !f.featureKey.startsWith('limit.')).map((f) => <li key={f.featureKey}>{t(`app.features.${f.featureKey.replace('.', '_')}`)}</li>)}
            </ul>}
            {offers.length ? (
              <ProCheckout
                cards={cards} transfer={transfer}
                title={t('app.billing.chooseBadge')} body={t('app.billing.chooseBadgeBody')} chooseFirst={t('app.billing.chooseBadgeFirst')}
                kinds={BADGE_KINDS.map((k) => ({ kind: k, label: t(`badges.kinds.${k}`) }))}
                offers={offers} presetKind={sub ? (sub.badgeKind ?? BADGE_KINDS[0]) : undefined}
              />
            ) : <p className="text-sm text-muted">{t('app.billing.priceNotSet')}</p>}
            {simulated && <div className="mt-4"><SimulatedNotice>{t('app.billing.simulated')}</SimulatedNotice></div>}
            <PaymentMarks className="mt-5" label={t('app.cards.accepted')} />
          </Card>
        )}
      </div>
      {(!transfer || cards.length > 0) && (
        <section className="mt-8">
          <SectionTitle title={t('app.cards.title')} />
          <CardWallet cards={cards} />
        </section>
      )}
      <section className="mt-8">
        <SectionTitle title={t('app.billing.history')} />
        {state.history.length === 0 ? <p className="text-sm text-muted">{t('app.billing.noHistory')}</p> : (
          <ul className="card divide-y divide-line">
            {state.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5 text-sm">
                <span>{h.plan.name} <Badge>{t(`app.billing.intervals.${h.interval}`)}</Badge></span>
                <span className="flex items-center gap-3"><span className="text-xs text-muted">{d(h.createdAt)}</span><StatusBadge status={h.status} label={status(h.status)} /><span className="tabular-nums">{m(h.priceMinor, h.currency)}</span></span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
