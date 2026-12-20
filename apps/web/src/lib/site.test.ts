import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const load = async () => (await import('./site')).SITE;

describe('public address', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllEnvs());

  it('is the production domain on Vercel, never localhost', async () => {
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'faith.example');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'http://localhost:3000');
    expect(await load()).toBe('https://faith.example');
  });
  it('is the configured domain when there is one', async () => {
    vi.stubEnv('VERCEL_PROJECT_PRODUCTION_URL', 'faith.example');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://faith.uz/');
    expect(await load()).toBe('https://faith.uz');
  });
});
