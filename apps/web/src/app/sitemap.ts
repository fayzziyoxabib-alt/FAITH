import { routing } from '@/i18n/routing';
import { tryPublicApi } from '@/lib/api';
import { SITE } from '@/lib/site';
import type { MetadataRoute } from 'next';

export const revalidate = 3600;

const PAGES = ['', '/marketplace', '/explore', '/courses', '/services', '/jobs', '/rewards', '/apps', '/communities', '/creators', '/orgs', '/news', '/videos', '/live', '/leaderboard', '/pricing', '/developers', '/download', '/about', '/help', '/terms', '/privacy'];

type Slugs = { slug: string }[];
const list = async (path: string): Promise<Slugs> => {
  const r = await tryPublicApi<Slugs | { items: Slugs }>(path, 3600);
  return r ? (Array.isArray(r) ? r : r.items ?? []) : [];
};
const address = (locale: string, path: string) => `${SITE}${locale === routing.defaultLocale ? '' : `/${locale}`}${path}`;

/** Every public page with its eight languages. A list the API cannot give right now is left out. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [products, courses, services, jobs, apps, campaigns] = await Promise.all([
    list('/marketplace/products?pageSize=48'), list('/courses'), list('/services?pageSize=48'), list('/jobs?pageSize=48'), list('/apps?pageSize=48'), list('/rewards/campaigns?pageSize=48'),
  ]);
  const of = (base: string, rows: Slugs) => rows.map((r) => `${base}/${encodeURIComponent(r.slug)}`);
  const paths = [...PAGES, ...of('/marketplace', products), ...of('/courses', courses), ...of('/services', services), ...of('/jobs', jobs), ...of('/apps', apps), ...of('/rewards', campaigns)];
  return paths.map((p) => ({
    url: address(routing.defaultLocale, p),
    alternates: { languages: Object.fromEntries(routing.locales.map((l) => [l, address(l, p)])) },
  }));
}
