/**
 * The language a first visit should open in, read from what the browser says about its person:
 * the country in a language tag (`ru-UZ` is someone in Uzbekistan) wins over the language, so a
 * visitor from Uzbekistan reads Uzbek, from Kazakhstan Kazakh, and so on. A language FAITH does not
 * speak falls back to English. Search engines and other robots get nothing here: they keep the
 * plain addresses, so every language stays at one address in search results.
 */
import { LOCALES } from '@faith/config';

/** Countries whose people are best served in one of FAITH's languages. */
const COUNTRY: Record<string, string> = {
  UZ: 'uz', KZ: 'kk', TR: 'tr', RU: 'ru', BY: 'ru', KG: 'ru', TJ: 'ru', TM: 'ru',
  CN: 'zh', TW: 'zh', HK: 'zh', MO: 'zh', SG: 'zh',
  ES: 'es', MX: 'es', AR: 'es', CO: 'es', CL: 'es', PE: 'es', VE: 'es', EC: 'es', GT: 'es', CU: 'es', BO: 'es', DO: 'es', HN: 'es', PY: 'es', SV: 'es', NI: 'es', CR: 'es', PA: 'es', UY: 'es',
  SA: 'ar', AE: 'ar', EG: 'ar', IQ: 'ar', JO: 'ar', KW: 'ar', LB: 'ar', LY: 'ar', MA: 'ar', OM: 'ar', QA: 'ar', SY: 'ar', TN: 'ar', YE: 'ar', DZ: 'ar', BH: 'ar', SD: 'ar', PS: 'ar',
};

const ROBOT = /bot|crawl|spider|slurp|mediapartners|facebookexternalhit|embedly|preview|lighthouse|headless|curl|wget|python|okhttp/i;

/** Language tags from an Accept-Language header, most wanted first. */
function tags(header: string) {
  return header.split(',').map((part, i) => {
    const [tag = '', ...params] = part.trim().split(';');
    const q = Number(params.find((p) => p.trim().startsWith('q='))?.split('=')[1] ?? 1);
    return { tag: tag.trim(), q: Number.isFinite(q) ? q : 0, i };
  }).filter((x) => x.tag && x.tag !== '*' && x.q > 0).sort((a, b) => b.q - a.q || a.i - b.i);
}

export function pickLocale(acceptLanguage: string | null, userAgent: string | null): string | null {
  if (!acceptLanguage || ROBOT.test(userAgent ?? '')) return null;
  const list = tags(acceptLanguage);
  if (!list.length) return null;
  for (const { tag } of list) {
    const [lang = '', ...rest] = tag.split(/[-_]/);
    const region = rest.find((s) => /^[a-z]{2}$/i.test(s))?.toUpperCase();
    if (region && COUNTRY[region]) return COUNTRY[region]!;
    if ((LOCALES as readonly string[]).includes(lang.toLowerCase())) return lang.toLowerCase();
  }
  return 'en';
}
