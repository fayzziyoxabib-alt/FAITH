import { LegalPage } from '@/components/layout/legal-page';
import { TERMS } from '@/content/legal';
import { pageMetadata } from '@/lib/meta';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata() {
  const t = await getTranslations();
  return pageMetadata('/terms', t('legal.termsTitle'), t('legal.terms1'));
}

export default async function TermsPage() {
  const t = await getTranslations();
  return <LegalPage title={t('legal.termsTitle')} summary={[t('legal.terms1'), t('legal.terms2'), t('legal.terms3')]} doc={TERMS} />;
}
