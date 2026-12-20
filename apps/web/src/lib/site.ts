/**
 * The site's public address, for links that leave it: canonical addresses, the sitemap, previews in
 * messengers. NEXT_PUBLIC_SITE_URL wins (set it when FAITH gets its own domain); on Vercel the
 * production domain is known without any setting, so a live site never announces localhost.
 */
const set = process.env.NEXT_PUBLIC_SITE_URL;
const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;

export const SITE = (set && !(vercel && /\/\/(localhost|127\.)/.test(set)) ? set : vercel ? `https://${vercel}` : 'http://localhost:3000').replace(/\/+$/, '');
