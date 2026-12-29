import { legalLocale, type PRIVACY, UPDATED } from '@/content/legal';
import { getLocale, getTranslations } from 'next-intl/server';
import { LegalText } from './legal-text';

/** One legal text: the short version in the reader's language, then every section in full. */
export async function LegalPage({ title, summary, doc }: { title: string; summary: string[]; doc: typeof PRIVACY }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const lang = legalLocale(locale);
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'Asia/Tashkent' }).format(UPDATED);
  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6">
      <h1 className="tracking-display text-4xl font-semibold">{title}</h1>
      <p className="mt-3 text-sm text-subtle">{t('legal.updated', { date })}</p>
      <section className="card mt-8 p-5 sm:p-6">
        <h2 className="font-semibold">{t('legal.short')}</h2>
        <ul className="mt-3 space-y-2.5 text-sm leading-relaxed text-muted">
          {summary.map((s) => <li key={s} className="flex gap-3"><span aria-hidden className="mt-[0.55em] size-1.5 shrink-0 rounded-full bg-neon" />{s}</li>)}
        </ul>
      </section>
      {lang !== locale && <p className="mt-8 text-sm text-subtle">{t('legal.languages')}</p>}
      <div lang={lang} dir="ltr" className="mt-10 space-y-9">
        {doc[lang].map((s) => (
          <section key={s.title}>
            <h2 className="text-lg font-semibold">{s.title}</h2>
            {s.body.map((p) => <p key={p} className="mt-2.5 leading-relaxed text-muted"><LegalText>{p}</LegalText></p>)}
          </section>
        ))}
      </div>
    </div>
  );
}
