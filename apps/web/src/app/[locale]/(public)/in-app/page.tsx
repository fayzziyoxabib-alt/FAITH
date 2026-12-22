import { EmptyState, LinkButton } from '@/components/ui/primitives';
import { getTranslations } from 'next-intl/server';
import { ShoppingBag } from 'lucide-react';

export const metadata = { robots: { index: false } };

/**
 * What the phone apps show where the website would take a payment: the app stores allow digital
 * purchases only through their own billing, so the app neither sells nor points elsewhere to buy.
 */
export default async function InApp() {
  const t = await getTranslations();
  return (
    <div className="mx-auto max-w-xl px-4 py-20">
      <EmptyState icon={<ShoppingBag size={22} />} title={t('inApp.title')} description={t('inApp.body')} action={<LinkButton href="/app" variant="secondary">{t('inApp.back')}</LinkButton>} />
    </div>
  );
}
