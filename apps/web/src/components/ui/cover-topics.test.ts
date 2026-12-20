import { describe, expect, it } from 'vitest';
import { motifFor } from './cover-topics';

describe('cover drawings', () => {
  it('follow the title when it says what the thing is, in any of the main languages', () => {
    expect(motifFor('Logistics Control Tower', 'WEBSITE_TEMPLATE')).toBe('route');
    expect(motifFor('Fintech Core Platform', 'SOURCE_CODE')).toBe('card');
    expect(motifFor('Telegram Bot Commerce Kit', 'SOURCE_CODE')).toBe('chat');
    expect(motifFor('Brend asoslari', 'COURSE')).toBe('type');
    expect(motifFor('Курс по продажам', 'COURSE')).toBe('growth');
  });
  it('fall back to the product type, then to a plain box', () => {
    expect(motifFor('NestJS SaaS Boilerplate', 'SOURCE_CODE')).toBe('code');
    expect(motifFor('Untitled', 'MEMBERSHIP')).toBe('circle');
    expect(motifFor(undefined, undefined)).toBe('box');
  });
});
