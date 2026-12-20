import { routing } from '@/i18n/routing';
import { SITE } from '@/lib/site';
import type { MetadataRoute } from 'next';

/** Public pages are open to search engines; accounts, checkout and the API are not. */
export default function robots(): MetadataRoute.Robots {
  const closed = ['app', 'admin', 'studio', 'space', 'checkout', 'cart', 'buy', 'meet', 'onboarding', 'verify-email', 'reset-password'];
  const prefixes = ['', ...routing.locales.filter((l) => l !== routing.defaultLocale).map((l) => `/${l}`)];
  return {
    // `/app` alone would also close `/apps`, so each area is listed as the page itself and what is under it.
    rules: { userAgent: '*', allow: '/', disallow: ['/api/', ...prefixes.flatMap((p) => closed.flatMap((c) => [`${p}/${c}$`, `${p}/${c}/`]))] },
    sitemap: `${SITE}/sitemap.xml`,
  };
}
