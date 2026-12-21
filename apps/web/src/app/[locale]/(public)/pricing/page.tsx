import { pageMetadata } from '@/lib/meta';
import { Approx } from '@/components/money/currency';
import { PaymentMarks } from '@/components/payments/marks';
import { Card, LinkButton } from '@/components/ui/primitives';
import { tryPublicApi } from '@/lib/api';
import { money, percent } from '@/lib/format';
import { DEFAULT_COMMISSION_BPS, FEATURES } from '@/lib/plan-features';
import { Check } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';

type Plan = { key: string; monthlyMinor: string | null; yearlyMinor: string | null; introMonthlyMinor: string | null; currency: string };

/** One way to pay for Pro: a crossed-out usual price when there is a better one, and what it means. */
function PriceBlock({ title, badge, was, price, per, note, minor, currency, testId }: {
  title: string; badge?: string; was?: string; price: string; per: string; note?: string; minor: string; currency: string; testId: string;
}) {
  return (
    <div className="flex flex-col rounded-xl border border-line p-4" data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">{title}</p>
        {badge && <span className="rounded-full bg-[color-mix(in_srgb,var(--neon)_14%,transparent)] px-2 py-0.5 text-[0.68rem] font-semibold tracking-wide text-neon uppercase">{badge}</span>}
      </div>
      {was && <s className="mt-3 text-sm text-subtle tabular-nums">{was}</s>}
      <p className={`${was ? 'mt-0.5' : 'mt-3'} font-display text-3xl font-semibold tabular-nums`}>{price}</p>
      <p className="text-sm text-muted">{per}</p>
      <Approx minor={minor} currency={currency} className="mt-1 text-xs" />
      {note && <p className="mt-3 text-xs leading-relaxed text-muted">{note}</p>}
    </div>
  );
}

export async function generateMetadata() {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return pageMetadata('/pricing', t('seo.pricing.title'), t('seo.pricing.description', { rate: percent(DEFAULT_COMMISSION_BPS, locale) }));
}

export default async function PricingPage() {
  const [t, locale, plans] = await Promise.all([getTranslations(), getLocale(), tryPublicApi<Plan[]>('/billing/plans', 60)]);
  const pro = plans?.find((p) => p.key === 'pro');
  const m = (minor: string | bigint) => money(String(minor), pro!.currency, locale);
  const monthly = pro?.monthlyMinor ? BigInt(pro.monthlyMinor) : null;
  // The first-month offer, which the server gives only to people who never had Pro.
  const intro = monthly && pro?.introMonthlyMinor && BigInt(pro.introMonthlyMinor) < monthly ? BigInt(pro.introMonthlyMinor) : null;
  const yearly = pro?.yearlyMinor ? BigInt(pro.yearlyMinor) : null;
  const yearList = monthly ? monthly * 12n : null;
  const off = yearly && yearList && yearly < yearList ? Number(((yearList - yearly) * 100n + yearList / 2n) / yearList) : 0;
  return (
    <div className="mx-auto max-w-5xl px-4 py-14 sm:px-6">
      <header className="max-w-2xl">
        <h1 className="tracking-display text-[length:var(--text-title)] font-semibold">{t('pricing.title')}</h1>
        <p className="mt-3 text-lg text-muted">{t('pricing.body', { rate: percent(DEFAULT_COMMISSION_BPS, locale) })}</p>
      </header>
      <div className="mt-10 grid gap-4 md:grid-cols-2">
        <Card className="flex flex-col p-6">
          <h2 className="font-display text-xl font-semibold">{t('app.plans.free')}</h2>
          <p className="mt-1 text-sm text-muted">{t('pricing.freeBody')}</p>
          <p className="mt-5 font-display text-4xl font-semibold">{money('0', pro?.currency ?? 'UZS', locale)}</p>
          <ul className="mt-5 mb-6 space-y-2 text-sm">
            {(['watch', 'buy', 'learn'] as const).map((k) => <li key={k} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-accent" />{t(`pricing.free.${k}`)}</li>)}
          </ul>
          <LinkButton href="/register" variant="secondary" className="mt-auto">{t('nav.register')}</LinkButton>
        </Card>
        <Card className="flex flex-col border-primary p-6">
          <h2 className="font-display text-xl font-semibold">{t('app.plans.pro')}</h2>
          <p className="mt-1 text-sm text-muted">{t('pricing.proBody')}</p>
          {monthly ? (
            <div className="mt-5 grid gap-3">
              <PriceBlock
                testId="price-monthly" title={t('pricing.monthly')} per={t('pricing.perMonth')} currency={pro!.currency}
                badge={intro ? t('pricing.newUser') : undefined} was={intro ? m(monthly) : undefined} price={m(intro ?? monthly)} minor={String(intro ?? monthly)}
                note={intro ? t('pricing.monthlyNote', { intro: m(intro), price: m(monthly) }) : undefined}
              />
              {yearly && (
                <PriceBlock
                  testId="price-yearly" title={t('pricing.yearly')} per={t('pricing.perYear')} currency={pro!.currency}
                  badge={off > 0 ? t('pricing.off', { pct: off }) : undefined} was={off > 0 ? m(yearList!) : undefined} price={m(yearly)} minor={String(yearly)}
                  note={t('pricing.yearlyNote')}
                />
              )}
            </div>
          ) : <p className="mt-5 font-display text-4xl font-semibold">{t('pricing.tbd')}</p>}
          <ul className="mt-5 mb-6 grid gap-2 text-sm">
            {(['sell', 'video', 'teach', 'chat', 'meet', 'work', 'brand', 'apps', 'badge'] as const).map((k) => <li key={k} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-accent" />{t(`pricing.pro.${k}`)}</li>)}
            {FEATURES.map((f) => <li key={f} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-accent" />{t(`app.features.${f.replace('.', '_')}`)}</li>)}
          </ul>
          <LinkButton href="/app/billing" className="mt-auto">{t('pricing.upgrade')}</LinkButton>
          <PaymentMarks className="mt-5" size="sm" label={t('footer.payments')} />
        </Card>
      </div>
      <p className="mt-8 text-sm text-muted">{t('pricing.after')}</p>
      <p className="mt-3 text-sm text-muted">{t('pricing.note', { rate: percent(DEFAULT_COMMISSION_BPS, locale) })}</p>
    </div>
  );
}
