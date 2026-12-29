import { describe, expect, it } from 'vitest';
import { freeOnly, isAppView, unsold } from './app-gate';

describe('the phone apps\u2019 web view', () => {
  it('is known by its own word, whatever the version or platform', () => {
    expect(isAppView('Mozilla/5.0 (Linux; Android) AppleWebKit/537.36 FAITHApp/2.4.2 (Android) FAITHAppView')).toBe(true);
    expect(isAppView('Mozilla/5.0 (iPhone) FAITHApp/9.9.9 (iOS) FAITHAppView')).toBe(true);
  });

  it('is not a browser, the Windows app or the apps\u2019 own requests', () => {
    expect(isAppView('Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Safari/537.36')).toBe(false);
    expect(isAppView('FAITHApp/2.4.2 (Android)')).toBe(false);
    expect(isAppView(null)).toBe(false);
  });

  it('lists only what is not sold', () => {
    expect(unsold([{ id: 1, product: null }, { id: 2, product: { slug: 'x' } }, { id: 3 }]).map((r) => r.id)).toEqual([1, 3]);
    expect(freeOnly([{ id: 1, priceFromMinor: '0' }, { id: 2, priceFromMinor: '15000000' }]).map((r) => r.id)).toEqual([1]);
  });
});
