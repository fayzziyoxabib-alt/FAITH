import { ProductCardView } from '@/components/commerce/product-card';
import { Breadcrumbs, EmptyState, SectionTitle } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { publicApi } from '@/lib/api';
import { freeOnly } from '@/lib/app-gate';
import { ApiError } from '@/lib/errors';
import { isInApp } from '@/lib/in-app';
import { money } from '@/lib/format';
import type { ProductCard } from '@/lib/types';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';

type Service = { slug: string; title: string; summary: string; currency: string; tags: string[]; packages: { priceMinor: string }[]; freelancer: { profile: { displayName: string; username: string } | null } };
type Data = { org: { name: string; slug: string }; products: ProductCard[]; services: Service[] };

/** What the organization's people sell: digital and physical products, and services. */
export default async function OrgCatalog({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [t, locale, inApp] = await Promise.all([getTranslations(), getLocale(), isInApp()]);
  let data: Data;
  try {
    data = await publicApi<Data>(`/directory/${encodeURIComponent(slug)}/catalog`, 60);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  if (inApp) data = { ...data, products: freeOnly(data.products) };
  return (
    <div className="mx-auto max-w-[92rem] px-4 py-10 sm:px-6 lg:px-8">
      <Breadcrumbs label={t('campus.directoryTitle')} items={[{ label: t('campus.directoryTitle'), href: '/orgs' }, { label: data.org.name, href: `/orgs/${data.org.slug}` }, { label: t('campus.catalog') }]} />
      <h1 className="tracking-display text-4xl font-semibold">{t('campus.catalogTitle', { name: data.org.name })}</h1>
      <p className="mt-2 mb-8 max-w-xl text-muted">{t('campus.catalogBody')}</p>
      {data.products.length === 0 && data.services.length === 0 && <EmptyState title={t('campus.catalogEmpty')} />}
      {data.products.length > 0 && (
        <section className="mb-10">
          <SectionTitle title={t('campus.products')} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{data.products.map((p) => <ProductCardView key={p.id} product={p} />)}</div>
        </section>
      )}
      {data.services.length > 0 && (
        <section>
          <SectionTitle title={t('campus.services')} />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {data.services.map((s) => (
              <Link key={s.slug} href={`/services/${s.slug}`} className="card hover-depth flex flex-col gap-1.5 p-4">
                <span className="font-medium">{s.title}</span>
                <span className="line-clamp-2 text-sm text-muted">{s.summary}</span>
                <span className="mt-auto flex items-center justify-between pt-2 text-xs text-subtle">
                  <span>{s.freelancer.profile?.displayName}</span>
                  {s.packages[0] && !inApp && <span className="text-sm text-ink">{t('services.from', { price: money(s.packages[0].priceMinor, s.currency, locale) })}</span>}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
