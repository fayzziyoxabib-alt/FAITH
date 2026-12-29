/**
 * The website is where people sign up and get to know FAITH. The work itself (the account, learning,
 * buying, communities, studio, admin) runs in the FAITH apps for Windows, Android and iOS, which
 * protect lessons and paid content from screenshots and screen recording.
 *
 * The proxy sends a browser that opens one of these pages to /open, which offers the apps.
 * The apps announce themselves: Android and iOS add `FAITHApp/<version>` to their user agent, the
 * Windows app adds it to every request it sends to FAITH, and Windows app versions older than 1.5
 * set the `faith_app` cookie from /open. None of this is a security boundary (any browser can claim
 * to be the app); the protection itself lives in the apps and on the server.
 */

/** Pages that open only inside the FAITH apps; checked against the path without its locale prefix. */
const APP_ONLY: readonly RegExp[] = [
  /^\/app(\/|$)/, // the account: learning, orders, messages, seller and creator tools
  /^\/admin(\/|$)/,
  /^\/studio\//, // broadcasting
  /^\/space\//, // community chat and voice
  /^\/checkout(\/|$)/,
  /^\/cart\/?$/,
  /^\/buy\//, // a seller's payment link
  /^\/live\/[^/]+/, // watching a broadcast (the list of broadcasts stays public)
];

export const APP_COOKIE = 'faith_app';
const APP_KINDS = new Set(['desktop', 'android', 'ios']);
const APP_AGENT = /\bFAITHApp\/\d/;

const APP_VIEW = /\bFAITHAppView\b/;

/**
 * The phone apps' web view, where the website shows no prices and no way to buy: Google Play and the
 * App Store take digital purchases only through their own billing. The apps' own screens and the
 * Windows app do not carry this mark.
 */
export const isAppView = (userAgent: string | null | undefined): boolean => APP_VIEW.test(userAgent ?? '');

/** Rows not sold as a product. Paid courses, videos and communities stay out of the apps' web view, as out of their own screens. */
export const unsold = <T extends { product?: unknown }>(rows: T[]): T[] => rows.filter((r) => !r.product);

/** Products that cost nothing: the only ones the apps' web view lists. */
export const freeOnly = <T extends { priceFromMinor: string }>(rows: T[]): T[] => rows.filter((r) => BigInt(r.priceFromMinor) === 0n);

export function isAppOnly(path: string): boolean {
  return APP_ONLY.some((re) => re.test(path));
}

export function isAppClient(userAgent: string | null | undefined, cookie: string | null | undefined): boolean {
  return APP_AGENT.test(userAgent ?? '') || APP_KINDS.has(cookie ?? '');
}

/** On by default; APP_GATE=off turns it off (local development and end-to-end tests in a browser). */
export function gateOn(): boolean {
  return process.env.APP_GATE !== 'off';
}

/** A path on this site to continue at, never a link elsewhere. */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return '/app';
  return raw.slice(0, 500);
}
