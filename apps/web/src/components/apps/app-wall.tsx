import { LinkButton, cx } from '@/components/ui/primitives';
import { getMeta } from '@/lib/api';
import { APP_COOKIE, isAppClient } from '@/lib/app-gate';
import type { Me } from '@/lib/types';
import { ShieldCheck } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';

/**
 * Whether this visitor must move to a FAITH app for protected content or meetings. The API refuses
 * browsers by the same rule; asking here lets a page explain itself instead of failing.
 */
export async function needsApp(me: Me | null, scope: 'content' | 'meetings' = 'content') {
  if (me?.roles.includes('founder')) return false;
  const [meta, head, jar] = await Promise.all([getMeta(), headers(), cookies()]);
  return !!meta?.appOnly?.[scope] && !isAppClient(head.get('user-agent'), jar.get(APP_COOKIE)?.value);
}

/** Stands where a player, a studio or a chat box would be, and opens the same page in the app. */
export async function AppWall({ next, className }: { next: string; className?: string }) {
  const t = await getTranslations();
  return (
    <div className={cx('lq grid place-items-center rounded-3xl p-6 text-center sm:p-10', className)} data-testid="app-wall">
      <div className="max-w-md">
        <span aria-hidden className="stat-icon mx-auto size-12!"><ShieldCheck size={22} /></span>
        <p className="mt-4 font-display text-xl font-semibold">{t('getApp.wallTitle')}</p>
        <p className="mt-2 text-sm text-muted">{t('getApp.wallBody')}</p>
        <LinkButton href={`/open?next=${encodeURIComponent(next)}`} size="lg" arrow className="mt-6">{t('getApp.wallOpen')}</LinkButton>
      </div>
    </div>
  );
}
