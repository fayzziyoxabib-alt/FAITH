import { routing } from '@/i18n/routing';
import type { Metadata } from 'next';
import { getLocale } from 'next-intl/server';
import { publicApi } from './api';

/** The picture shown when a link to FAITH is shared. Drawn by scripts/brand-assets.mjs. */
export const SHARE_IMAGE = { url: '/brand/share.png', width: 1200, height: 630, alt: 'FAITH' };

const clip = (s?: string | null) => {
  const text = s?.replace(/\s+/g, ' ').trim();
  return text ? (text.length > 200 ? `${text.slice(0, 197)}…` : text) : undefined;
};

/**
 * Title, description, canonical address and share preview of one public page. `path` is the page's
 * address without the language prefix; filters and paging in the query never make a second page.
 */
export async function pageMetadata(path: string, title: string, description?: string | null): Promise<Metadata> {
  const locale = await getLocale();
  const url = `${locale === routing.defaultLocale ? '' : `/${locale}`}${path}` || '/';
  const desc = clip(description);
  return {
    title,
    ...(desc ? { description: desc } : {}),
    alternates: { canonical: url },
    openGraph: { title, ...(desc ? { description: desc } : {}), url, siteName: 'FAITH', type: 'website', locale, images: [SHARE_IMAGE] },
    twitter: { card: 'summary_large_image', title, ...(desc ? { description: desc } : {}), images: [SHARE_IMAGE.url] },
  };
}

/**
 * The same for a public page about one record, so a shared link (Telegram, search results, a
 * browser tab) names what it points to. A missing or private record keeps the site's own title.
 * It reads the public view through the data cache, as the pages themselves do.
 */
export async function recordMetadata<T>(path: string, page: string, pick: (r: T) => { title?: string | null; description?: string | null }): Promise<Metadata> {
  const record = await publicApi<T>(path, 30).catch(() => null);
  if (!record) return {};
  const { title, description } = pick(record);
  return title ? pageMetadata(page, title, description) : {};
}
