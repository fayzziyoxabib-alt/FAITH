/**
 * Facts about a page in the vocabulary search engines read (schema.org): the organization, a course,
 * a vacancy, a product. Only what the page itself shows; nothing is invented to fill a field.
 */
import { routing } from '../i18n/routing';
import { toMajorString } from '@faith/money';
import { fileUrl } from './format';
import { SITE } from './site';
import type { Job, ProductDetail } from './types';

export type Fact = Record<string, unknown>;

/** The facts as the text of a script. `<` is escaped so that no text from a person can close it. */
export const factsText = (data: Fact) => JSON.stringify({ '@context': 'https://schema.org', ...data }).replace(/</g, '\\u003c');

const address = (locale: string, path: string) => `${SITE}${locale === routing.defaultLocale ? '' : `/${locale}`}${path}`;
const faith = { '@id': `${SITE}/#organization` };

/** FAITH's founder, as the About page presents him, and where to reach him. */
export const FOUNDER = {
  name: 'Fayzziyo', email: 'fayzziyoxabib@gmail.com', phone: '+998906950977', phoneText: '+998 90 695 09 77',
  telegram: 'https://t.me/faithrasmiy', telegramText: '@faithrasmiy', school: 'Riga Nordic University',
  stack: ['JavaScript', 'TypeScript', 'React', 'Next.js', 'Node.js', 'Three.js'],
} as const;

const founder = {
  '@type': 'Person', '@id': `${SITE}/about#founder`, name: FOUNDER.name, jobTitle: 'Founder & Software Engineer',
  email: `mailto:${FOUNDER.email}`, telephone: FOUNDER.phone, sameAs: [FOUNDER.telegram], url: `${SITE}/about`,
  alumniOf: { '@type': 'CollegeOrUniversity', name: FOUNDER.school }, nationality: { '@type': 'Country', name: 'Uzbekistan' },
  knowsAbout: [...FOUNDER.stack, 'Full-stack web development', 'AI integration', 'E-commerce', 'SaaS'],
  worksFor: faith,
};

/** The founder's page: who made FAITH, for people and for search engines. */
export const founderFacts = (): Fact => ({ '@graph': [{ '@type': 'ProfilePage', '@id': `${SITE}/about`, url: `${SITE}/about`, mainEntity: { '@id': founder['@id'] } }, founder] });

/** What people call FAITH when they look for it: the words of the logo, and the address. */
const NAMES = ['FAITH Agency', 'FAITH Agency Group', 'faithagency.uz'];

export const siteFacts = (description: string): Fact => ({
  '@graph': [
    {
      '@type': 'Organization', ...faith, name: 'FAITH', alternateName: NAMES, url: SITE, logo: `${SITE}/icons/icon-512.png`, description,
      // Based in Uzbekistan: not to be taken for an agency of a similar name elsewhere.
      address: { '@type': 'PostalAddress', addressCountry: 'UZ' }, areaServed: 'UZ', foundingLocation: { '@type': 'Country', name: 'Uzbekistan' },
      founder: { '@id': founder['@id'], '@type': 'Person', name: FOUNDER.name }, sameAs: [FOUNDER.telegram],
      contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: FOUNDER.email, telephone: FOUNDER.phone, availableLanguage: ['uz', 'ru', 'en'] },
    },
    { '@type': 'WebSite', '@id': `${SITE}/#website`, name: 'FAITH', alternateName: NAMES, url: SITE, publisher: faith, inLanguage: [...routing.locales] },
  ],
});

/** Where a page stands: its section, then the page. */
const trail = (locale: string, section: { name: string; path: string }, name: string, path: string): Fact => ({
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: section.name, item: address(locale, section.path) },
    { '@type': 'ListItem', position: 2, name, item: address(locale, path) },
  ],
});

const offer = (minor: string, currency: string, url: string): Fact => ({
  '@type': 'Offer', price: toMajorString(BigInt(minor), currency), priceCurrency: currency, availability: 'https://schema.org/InStock', url,
});

export function courseFacts(locale: string, section: string, c: {
  slug: string; title: string; summary: string; language?: string; creator: { profile: { displayName: string } | null };
  org?: { name: string } | null; product: { priceFromMinor: string; currency: string } | null; sections: { lessons: { durationSec: number | null }[] }[];
}): Fact {
  const path = `/courses/${c.slug}`;
  const minutes = Math.round(c.sections.flatMap((s) => s.lessons).reduce((sum, l) => sum + (l.durationSec ?? 0), 0) / 60);
  const teacher = c.creator.profile?.displayName;
  return {
    '@graph': [
      {
        '@type': 'Course', name: c.title, description: c.summary, url: address(locale, path), ...(c.language ? { inLanguage: c.language } : {}),
        provider: c.org ? { '@type': 'Organization', name: c.org.name } : { '@type': 'Organization', name: 'FAITH', url: SITE },
        offers: c.product
          ? { ...offer(c.product.priceFromMinor, c.product.currency, address(locale, path)), category: 'Paid' }
          : { '@type': 'Offer', price: '0', priceCurrency: 'UZS', category: 'Free', url: address(locale, path) },
        hasCourseInstance: {
          '@type': 'CourseInstance', courseMode: 'Online', ...(minutes ? { courseWorkload: `PT${minutes}M` } : {}),
          ...(teacher ? { instructor: { '@type': 'Person', name: teacher } } : {}),
        },
      },
      trail(locale, { name: section, path: '/courses' }, c.title, path),
    ],
  };
}

const EMPLOYMENT: Record<string, string> = { FULL_TIME: 'FULL_TIME', PART_TIME: 'PART_TIME', CONTRACT: 'CONTRACTOR', INTERNSHIP: 'INTERN' };

export function jobFacts(locale: string, section: string, j: Job & { description: string; org: Job['org'] & { website?: string | null } }): Fact {
  const path = `/jobs/${j.slug}`;
  const remote = j.workplace === 'REMOTE';
  const crumbs = trail(locale, { name: section, path: '/jobs' }, j.title, path);
  // A vacancy without its date or its country is not one a search engine may show. The pay is left
  // out: a vacancy here does not say whether it is by the month or the hour.
  if (!j.publishedAt || !j.country) return crumbs;
  return {
    '@graph': [
      {
        '@type': 'JobPosting', title: j.title, description: j.description, datePosted: j.publishedAt, url: address(locale, path), directApply: true,
        ...(EMPLOYMENT[j.employmentType] ? { employmentType: EMPLOYMENT[j.employmentType] } : {}),
        hiringOrganization: { '@type': 'Organization', name: j.org.name, ...(j.org.website ? { sameAs: j.org.website } : {}) },
        ...(remote ? { jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: j.country } } : {}),
        ...(!remote ? { jobLocation: { '@type': 'Place', address: { '@type': 'PostalAddress', ...(j.location ? { addressLocality: j.location } : {}), addressCountry: j.country } } } : {}),
      },
      crumbs,
    ],
  };
}

export function productFacts(locale: string, section: string, p: ProductDetail): Fact {
  const path = `/marketplace/${p.slug}`;
  return {
    '@graph': [
      {
        '@type': 'Product', name: p.title, description: p.summary, url: address(locale, path), brand: { '@type': 'Brand', name: p.store.name },
        ...(p.coverKey ? { image: new URL(fileUrl(p.coverKey), SITE).href } : {}),
        offers: offer(p.priceFromMinor, p.currency, address(locale, path)),
        // Stars only from people who bought it, and only once somebody has rated.
        ...(p.ratingCount > 0 ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: (p.ratingSum / p.ratingCount).toFixed(1), reviewCount: p.ratingCount } } : {}),
      },
      trail(locale, { name: section, path: '/marketplace' }, p.title, path),
    ],
  };
}
