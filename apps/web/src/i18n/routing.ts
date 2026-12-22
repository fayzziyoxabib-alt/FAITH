import { DEFAULT_LOCALE, LOCALES } from '@faith/config';
import { defineRouting } from 'next-intl/routing';

/** Uzbek is the default and has no URL prefix; every other language lives under /{locale}. */
export const routing = defineRouting({
  locales: LOCALES,
  defaultLocale: DEFAULT_LOCALE,
  localePrefix: 'as-needed',
  // The first visit is sent to the visitor's language by the proxy (lib/visitor-locale); after
  // that this cookie, which the language menu also writes, keeps the language they read last.
  localeDetection: false,
  localeCookie: { name: 'FAITH_LANG', maxAge: 365 * 86_400 },
});
