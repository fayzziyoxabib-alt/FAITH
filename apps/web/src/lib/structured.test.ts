import { describe, expect, it, vi } from 'vitest';

vi.mock('./site', () => ({ SITE: 'https://faith.example' }));
const { courseFacts, factsText, jobFacts, productFacts } = await import('./structured');

type Fact = Record<string, any>;
const main = (f: Fact) => f['@graph'][0] as Fact;

describe('structured data', () => {
  it('cannot be broken out of by what a person wrote', () => {
    const html = factsText({ name: '</script><script>alert(1)</script>' });
    expect(html).not.toContain('<');
    expect(JSON.parse(html).name).toBe('</script><script>alert(1)</script>');
  });

  it('gives a free course a price of zero and a paid one its real price', () => {
    const c = { slug: 'a', title: 'A', summary: 'S', creator: { profile: { displayName: 'T' } }, product: null, sections: [{ lessons: [{ durationSec: 600 }, { durationSec: null }] }] };
    expect(main(courseFacts('uz', 'Kurslar', c)).offers).toMatchObject({ price: '0', category: 'Free' });
    expect(main(courseFacts('uz', 'Kurslar', c)).hasCourseInstance.courseWorkload).toBe('PT10M');
    const paid = main(courseFacts('ru', 'Курсы', { ...c, product: { priceFromMinor: '1999', currency: 'USD' } }));
    expect(paid.offers).toMatchObject({ price: '19.99', priceCurrency: 'USD' });
    expect(paid.url).toBe('https://faith.example/ru/courses/a');
  });

  it('describes a vacancy only when its date and country are known', () => {
    const j = { id: '1', slug: 'dev', title: 'Dev', description: 'D', employmentType: 'CONTRACT', workplace: 'REMOTE', experience: 'MID', location: null, country: 'Uzbekistan', currency: 'UZS', salaryMinMinor: '1', salaryMaxMinor: '2', skills: [], publishedAt: '2026-12-01T00:00:00Z', org: { name: 'O', slug: 'o', verifiedAt: null } };
    expect(main(jobFacts('uz', 'Ishlar', j))).toMatchObject({ '@type': 'JobPosting', employmentType: 'CONTRACTOR', jobLocationType: 'TELECOMMUTE' });
    expect(jobFacts('uz', 'Ishlar', { ...j, country: null })['@type']).toBe('BreadcrumbList');
  });

  it('shows stars only once somebody has rated', () => {
    const p = { slug: 'p', title: 'P', summary: 'S', currency: 'USD', priceFromMinor: '1000', coverKey: null, ratingCount: 0, ratingSum: 0, store: { slug: 's', name: 'Shop' } } as never;
    expect(main(productFacts('uz', 'M', p))).not.toHaveProperty('aggregateRating');
    expect(main(productFacts('uz', 'M', { ...(p as object), ratingCount: 2, ratingSum: 9 } as never)).aggregateRating).toMatchObject({ ratingValue: '4.5', reviewCount: 2 });
  });
});
