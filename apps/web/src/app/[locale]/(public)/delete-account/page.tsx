import { LegalText } from '@/components/layout/legal-text';
import { LinkButton } from '@/components/ui/primitives';
import { DELETE_ACCOUNT, legalLocale } from '@/content/legal';
import { pageMetadata } from '@/lib/meta';
import { getLocale, getTranslations } from 'next-intl/server';

export async function generateMetadata() {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return pageMetadata('/delete-account', t('legal.deleteTitle'), DELETE_ACCOUNT[legalLocale(locale)].intro.join(' '));
}

/** How to delete an account, open to everyone: Google Play links here for people without the app. */
export default async function DeleteAccountPage() {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const lang = legalLocale(locale);
  const { intro, sections } = DELETE_ACCOUNT[lang];
  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
      <h1 className="tracking-display text-4xl font-semibold">{t('legal.deleteTitle')}</h1>
      {lang !== locale && <p className="mt-3 text-sm text-subtle">{t('legal.languages')}</p>}
      <div lang={lang} dir="ltr">
        <div className="mt-4 space-y-1 leading-relaxed text-muted">{intro.map((p) => <p key={p}>{p}</p>)}</div>
        <div className="mt-10 space-y-9">
          {sections.map((s) => (
            <section key={s.title}>
              <h2 className="text-lg font-semibold">{s.title}</h2>
              {s.steps && <ol className="mt-2.5 list-decimal space-y-1.5 ps-5 leading-relaxed text-muted">{s.steps.map((p) => <li key={p}><LegalText>{p}</LegalText></li>)}</ol>}
              {s.body?.length === 1 && <p className="mt-2.5 leading-relaxed text-muted"><LegalText>{s.body[0]!}</LegalText></p>}
              {s.body && s.body.length > 1 && <ul className="mt-2.5 list-disc space-y-1.5 ps-5 leading-relaxed text-muted">{s.body.map((p) => <li key={p}><LegalText>{p}</LegalText></li>)}</ul>}
            </section>
          ))}
        </div>
      </div>
      <div className="mt-10 flex flex-wrap gap-2">
        <LinkButton href="/app/settings">{t('nav.settings')}</LinkButton>
        <LinkButton href="/privacy" variant="secondary">{t('legal.privacyTitle')}</LinkButton>
      </div>
    </div>
  );
}
