import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';
import { routing } from './i18n/routing';
import { isAppView } from './lib/app-gate';
import { pickLocale } from './lib/visitor-locale';

const intl = createMiddleware(routing);

/** The language a person last read FAITH in. Its absence marks a first visit. */
const LANG_COOKIE = 'FAITH_LANG';
const YEAR = 365 * 86_400;

const prefixOf = (path: string) => routing.locales.find((l) => l !== routing.defaultLocale && (path === `/${l}` || path.startsWith(`/${l}/`)));

/**
 * On a first visit to an address without a language, a person is sent to their own language (see
 * pickLocale). After that the language they read last, or chose, stays: nobody is moved again.
 */
/** Pages where something is paid for. Inside the phone apps' web view they lead to a note instead. */
const PURCHASE_PAGE = /^\/(cart|checkout|buy|pricing|access|app\/billing)(\/|$)/;

export default function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const prefix = prefixOf(pathname);
  const bare = prefix ? pathname.slice(prefix.length + 1) || '/' : pathname;
  // Someone in the app has it already, and Google Play allows no app to offer installers of its own.
  const instead = PURCHASE_PAGE.test(bare) ? '/in-app' : /^\/download\/?$/.test(bare) ? '/app' : null;
  if (instead && isAppView(req.headers.get('user-agent'))) {
    const to = req.nextUrl.clone();
    to.pathname = `${prefix ? `/${prefix}` : ''}${instead}`;
    to.search = '';
    return NextResponse.redirect(to, 307);
  }
  // A page someone opens (not a prefetch); only a whole page load is ever redirected.
  const visit = req.method === 'GET' && !req.headers.has('next-router-prefetch');
  const load = visit && !req.headers.has('rsc');
  if (!prefix && load && !req.cookies.has(LANG_COOKIE)) {
    const locale = pickLocale(req.headers.get('accept-language'), req.headers.get('user-agent'));
    if (locale && locale !== routing.defaultLocale) {
      const to = req.nextUrl.clone();
      to.pathname = `/${locale}${pathname === '/' ? '' : pathname}`;
      const res = NextResponse.redirect(to, 307);
      res.cookies.set(LANG_COOKIE, locale, { path: '/', maxAge: YEAR, sameSite: 'lax' });
      res.headers.set('Vary', 'Accept-Language, Cookie');
      return res;
    }
  }
  const res = intl(req);
  if (visit) res.cookies.set(LANG_COOKIE, prefix ?? routing.defaultLocale, { path: '/', maxAge: YEAR, sameSite: 'lax' });
  return res;
}

export const config = {
  matcher: ['/((?!api|_next|_vercel|brand|icons|.*\\..*).*)'],
};
