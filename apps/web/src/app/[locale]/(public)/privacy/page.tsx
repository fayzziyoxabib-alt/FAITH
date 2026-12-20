import { LegalPage } from '@/components/layout/legal-page';
import { PRIVACY } from '@/content/legal';
import { pageMetadata } from '@/lib/meta';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata() {
  const t = await getTranslations();
  return pageMetadata('/privacy', t('legal.privacyTitle'), t('legal.privacy1'));
}

export default async function PrivacyPage() {
  const t = await getTranslations();
  return <LegalPage title={t('legal.privacyTitle')} summary={[t('legal.privacy1'), t('legal.privacy2'), t('legal.privacy3')]} doc={PRIVACY} />;
}
