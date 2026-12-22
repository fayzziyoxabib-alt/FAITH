import { describe, expect, it } from 'vitest';
import { pickLocale } from './visitor-locale';

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1';

describe('the language of a first visit', () => {
  it('follows the country first, then the language', () => {
    expect(pickLocale('ru-UZ,ru;q=0.9', PHONE)).toBe('uz');
    expect(pickLocale('uz-Latn-UZ,uz;q=0.9', PHONE)).toBe('uz');
    expect(pickLocale('ru-RU,ru;q=0.9,en;q=0.8', PHONE)).toBe('ru');
    expect(pickLocale('ru-KZ', PHONE)).toBe('kk');
    expect(pickLocale('zh-CN,zh;q=0.9', PHONE)).toBe('zh');
    expect(pickLocale('en-US,en;q=0.9', PHONE)).toBe('en');
    expect(pickLocale('es-MX', PHONE)).toBe('es');
    expect(pickLocale('ar-SA', PHONE)).toBe('ar');
    expect(pickLocale('tr', PHONE)).toBe('tr');
  });

  it('takes the most wanted language that FAITH speaks, and English for the rest', () => {
    expect(pickLocale('de-DE,de;q=0.9,ru;q=0.8', PHONE)).toBe('ru');
    expect(pickLocale('en;q=0.5,uz;q=0.9', PHONE)).toBe('uz');
    expect(pickLocale('de-DE,fr;q=0.8', PHONE)).toBe('en');
  });

  it('leaves robots and browsers that say nothing alone', () => {
    expect(pickLocale('zh-CN', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')).toBeNull();
    expect(pickLocale(null, PHONE)).toBeNull();
    expect(pickLocale('*', PHONE)).toBeNull();
  });
});
