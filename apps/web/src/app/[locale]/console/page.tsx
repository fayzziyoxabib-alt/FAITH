import { redirect } from '@/i18n/navigation';
import { getMe } from '@/lib/api';
import type { Metadata } from 'next';
import { getLocale } from 'next-intl/server';

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * Where the FAITH Admin app opens. One app for everyone who runs something: the founder and staff
 * land in the admin console, the people of a campus in their campus, each by their own login.
 */
export default async function Console() {
  const [me, locale] = await Promise.all([getMe(), getLocale()]);
  if (!me) return redirect({ href: '/login?next=/console', locale });
  return redirect({ href: me.permissions.includes('admin.access') ? '/admin' : me.workspaces.includes('campus') ? '/app/campus' : '/app', locale });
}
