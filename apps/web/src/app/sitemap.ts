import { routing } from '@/i18n/routing';
import { tryPublicApi } from '@/lib/api';
import { SITE } from '@/lib/site';
import type { MetadataRoute } from 'next';

export const revalidate = 3600;

const PAGES = ['', '/marketplace', '/explore', '/courses', '/services', '/jobs', '/rewards', '/apps', '/communities', '/creators', '/orgs', '/news', '/videos', '/live', '/leaderboard', '/pricing', '/developers', '/download', '/about', '/help', '/terms', '/privacy', '/delete-account'];

type Rows = Record<string, unknown>[];
const list = async (path: string): Promise<Rows> => {
  const r = await tryPublicApi<Rows | { items: Rows }>(path, 3600);
  return r ? (Array.isArray(r) ? r : r.items ?? []) : [];
};
const address = (locale: string, path: string) => `${SITE}${locale === routing.defaultLocale ? '' : `/${locale}`}${path}`;

/** Every public page with its eight languages. A list the API cannot give right now is left out. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [products, courses, services, jobs, apps, campaigns, communities, orgs, news, videos] = await Promise.all([
    list('/marketplace/products?pageSize=48'), list('/courses'), list('/services?pageSize=48'), list('/jobs?pageSize=48'), list('/apps?pageSize=48'), list('/rewards/campaigns?pageSize=48'),
    list('/communities'), list('/directory'), list('/news?pageSize=48'), list('/videos?pageSize=48'),
  ]);
  const of = (base: string, rows: Rows, key = 'slug') => rows.filter((r) => typeof r[key] === 'string').map((r) => `${base}/${encodeURIComponent(r[key] as string)}`);
  const paths = [...PAGES, ...of('/marketplace', products), ...of('/courses', courses), ...of('/services', services), ...of('/jobs', jobs), ...of('/apps', apps), ...of('/rewards', campaigns),
    ...of('/communities', communities.filter((c) => c.visibility === 'PUBLIC')), ...of('/orgs', orgs), ...of('/news', news), ...of('/videos', videos, 'id')];
  return paths.map((p) => ({
    url: address(routing.defaultLocale, p),
    alternates: { languages: Object.fromEntries(routing.locales.map((l) => [l, address(l, p)])) },
  }));
}
