import { pageMetadata } from '@/lib/meta';
import { JsonLd } from '@/components/seo/json-ld';
import { FaithLockup } from '@/components/ui/logo';
import { AutoForm } from '@/components/ui/client';
import { Card, LinkButton } from '@/components/ui/primitives';
import { FOUNDER, founderFacts } from '@/lib/structured';
import { Check, GraduationCap, Languages, Mail, MapPin, Phone, Send } from 'lucide-react';
import { getTranslations } from 'next-intl/server';

const EXPERTISE = ['fullstack', 'engineering', 'web3d', 'ai', 'commerce', 'saas', 'automation', 'telegram', 'api', 'architecture'] as const;

export async function generateMetadata() {
  const t = await getTranslations();
  return pageMetadata('/about', t('about.metaTitle'), t('about.metaDescription'));
}

/** What FAITH is, who made it, and how to reach him: by mail, phone, Telegram or a request. */
export default async function AboutPage() {
  const t = await getTranslations();
  const contacts = [
    { icon: <Mail size={16} />, label: t('about.founder.email'), text: FOUNDER.email, href: `mailto:${FOUNDER.email}` },
    { icon: <Phone size={16} />, label: t('about.founder.phone'), text: FOUNDER.phoneText, href: `tel:${FOUNDER.phone}` },
    { icon: <Send size={16} />, label: t('about.founder.telegram'), text: FOUNDER.telegramText, href: FOUNDER.telegram },
  ];
  return (
    <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6">
      <JsonLd data={founderFacts()} />
      <div className="max-w-3xl">
        <FaithLockup height={64} />
        <h1 className="tracking-display mt-10 text-[length:var(--text-title)] leading-[1.06] font-semibold">{t('about.title')}</h1>
        <div className="prose-faith mt-6 text-lg text-muted">
          <p>{t('about.p1')}</p>
          <p>{t('about.p2')}</p>
          <p>{t('about.p3')}</p>
        </div>
        <LinkButton href="/register" size="lg" className="mt-6">{t('home.ctaStart')}</LinkButton>
      </div>

      <section id="founder" aria-labelledby="founder-title" className="mt-20 scroll-mt-24" data-testid="founder">
        <p className="eyebrow">{t('about.founder.eyebrow')}</p>
        <div className="mt-4 grid gap-6 lg:grid-cols-[1.5fr_1fr]">
          <Card className="p-6 sm:p-8">
            <div className="flex items-center gap-4">
              <span aria-hidden className="grid size-16 shrink-0 place-items-center rounded-full bg-neon font-display text-2xl font-semibold text-black">F</span>
              <div>
                <h2 id="founder-title" className="font-display text-2xl font-semibold">{FOUNDER.name}</h2>
                <p className="text-sm text-neon">{t('about.founder.role')}</p>
              </div>
            </div>
            <div className="prose-faith mt-6 text-muted">
              <p>{t('about.founder.bio1')}</p>
              <p>{t('about.founder.bio2')}</p>
              <p>{t('about.founder.bio3')}</p>
            </div>
            <ul className="mt-6 grid gap-2 text-sm sm:grid-cols-3">
              <li className="flex items-center gap-2"><GraduationCap size={16} className="shrink-0 text-neon" />{FOUNDER.school}</li>
              <li className="flex items-center gap-2"><MapPin size={16} className="shrink-0 text-neon" />{t('about.founder.location')}</li>
              <li className="flex items-center gap-2"><Languages size={16} className="shrink-0 text-neon" />{t('about.founder.language')}</li>
            </ul>
            <h3 className="mt-8 text-sm font-medium">{t('about.founder.stack')}</h3>
            <ul className="mt-3 flex flex-wrap gap-2">
              {FOUNDER.stack.map((s) => <li key={s} className="rounded-full border border-line px-3 py-1 font-mono text-xs">{s}</li>)}
            </ul>
            <h3 className="mt-8 text-sm font-medium">{t('about.founder.expertise')}</h3>
            <ul className="mt-3 grid gap-2 text-sm text-muted sm:grid-cols-2">
              {EXPERTISE.map((k) => <li key={k} className="flex gap-2"><Check size={16} className="mt-0.5 shrink-0 text-neon" />{t(`about.founder.areas.${k}`)}</li>)}
            </ul>
            <div className="mt-8 grid gap-5 sm:grid-cols-2">
              <div><h3 className="text-sm font-medium">{t('about.founder.focusTitle')}</h3><p className="mt-2 text-sm text-muted">{t('about.founder.focus')}</p></div>
              <div><h3 className="text-sm font-medium">{t('about.founder.philosophyTitle')}</h3><p className="mt-2 text-sm text-muted">{t('about.founder.philosophy')}</p></div>
            </div>
          </Card>
          <div className="grid content-start gap-6">
            <Card className="p-6">
              <h3 className="font-display text-lg font-semibold">{t('about.founder.contactTitle')}</h3>
              <p className="mt-1 text-sm text-muted">{t('about.founder.collab')}</p>
              <ul className="mt-5 grid gap-3">
                {contacts.map((c) => (
                  <li key={c.href}>
                    <a href={c.href} target={c.href.startsWith('http') ? '_blank' : undefined} rel={c.href.startsWith('http') ? 'noopener noreferrer' : undefined} className="flex items-center gap-3 rounded-xl border border-line p-3 transition-colors hover:border-neon">
                      <span aria-hidden className="stat-icon shrink-0">{c.icon}</span>
                      <span className="min-w-0"><span className="block text-xs text-muted">{c.label}</span><span className="block truncate text-sm font-medium">{c.text}</span></span>
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
            <Card className="p-6" data-testid="lead-form">
              <h3 className="font-display text-lg font-semibold">{t('about.founder.formTitle')}</h3>
              <p className="mt-1 mb-5 text-sm text-muted">{t('about.founder.formBody')}</p>
              <AutoForm
                endpoint="/contact/lead" submitLabel={t('about.founder.send')} success={t('about.founder.sent')} resetOnSuccess
                fields={[
                  { name: 'firstName', label: t('about.founder.firstName'), required: true, autoComplete: 'given-name' },
                  { name: 'lastName', label: t('about.founder.lastName'), autoComplete: 'family-name' },
                  { name: 'phone', label: t('about.founder.phoneField'), required: true, placeholder: '+998 90 123 45 67', autoComplete: 'tel', hint: t('about.founder.phoneHint') },
                ]}
              />
            </Card>
          </div>
        </div>
      </section>
    </div>
  );
}
