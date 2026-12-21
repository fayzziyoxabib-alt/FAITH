import { OpenInApp } from '@/components/apps/open-in-app';
import { buttonClass, Card, LinkButton } from '@/components/ui/primitives';
import { routing } from '@/i18n/routing';
import { getMe } from '@/lib/api';
import { safeNext } from '@/lib/app-gate';
import { DESKTOP } from '@/lib/desktop';
import { ANDROID, IOS } from '@/lib/mobile';
import { SITE } from '@/lib/site';
import { Apple, Download, Monitor, RefreshCw, ShieldCheck, Smartphone, UserCheck } from 'lucide-react';
import { getLocale, getTranslations } from 'next-intl/server';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('getApp.title'), robots: { index: false } };
}

/**
 * Where the website sends a browser that opens a page of the FAITH apps (see lib/app-gate.ts):
 * the site is for signing up and getting to know FAITH, the work itself runs in the apps.
 */
export default async function OpenInAppPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const [t, locale, { next: rawNext }, me] = await Promise.all([getTranslations(), getLocale(), searchParams, getMe().catch(() => null)]);
  const next = safeNext(rawNext);
  const localizedNext = locale === routing.defaultLocale ? next : `/${locale}${next}`;
  const name = me?.profile?.displayName ?? me?.email ?? null;

  const why = [
    { icon: ShieldCheck, title: t('getApp.whyProtectTitle'), body: t('getApp.whyProtectBody') },
    { icon: RefreshCw, title: t('getApp.whyFreshTitle'), body: t('getApp.whyFreshBody') },
    { icon: UserCheck, title: t('getApp.whyAccountTitle'), body: t('getApp.whyAccountBody') },
  ];

  return (
    <div className="mx-auto max-w-5xl overflow-x-clip px-4 py-14 sm:px-6 lg:py-20">
      <section className="max-w-2xl">
        <p className="eyebrow mb-3">{t('getApp.eyebrow')}</p>
        <h1 className="tracking-display text-[length:var(--text-title)] leading-[1.06] font-semibold">{t('getApp.title')}</h1>
        {name && <p className="mt-4 text-lg text-ink" data-testid="open-greeting">{t('getApp.signedIn', { name })}</p>}
        <p className="mt-4 text-lg text-muted">{t('getApp.body')}</p>
        <div className="mt-8">
          <OpenInApp
            next={next}
            localizedNext={localizedNext}
            androidPackage={ANDROID.package}
            androidFallback={ANDROID.available ? ANDROID.apk.url : `${SITE}/download`}
            label={t('getApp.openApp')}
            hint={t('getApp.openHint')}
          />
        </div>
      </section>

      <section className="mt-14 grid gap-4 md:grid-cols-3" aria-label={t('getApp.platforms')}>
        <Card className="flex flex-col p-6">
          <Monitor aria-hidden size={22} strokeWidth={1.6} className="text-accent" />
          <h2 className="mt-4 font-semibold">{t('getApp.windows')}</h2>
          <p className="mt-1 text-sm text-muted">{t('getApp.windowsNote', { size: DESKTOP.installer.size, version: DESKTOP.version })}</p>
          <a href={DESKTOP.installer.url} className={`${buttonClass('secondary', 'md')} mt-5 self-start`} data-testid="open-windows">
            <Download aria-hidden className="size-4" />{t('getApp.download')}
          </a>
        </Card>
        <Card className="flex flex-col p-6">
          <Smartphone aria-hidden size={22} strokeWidth={1.6} className="text-accent" />
          <h2 className="mt-4 font-semibold">{t('getApp.android')}</h2>
          {ANDROID.available ? (
            <>
              <p className="mt-1 text-sm text-muted">{t('getApp.androidNote', { size: ANDROID.apk.size, version: ANDROID.version })}</p>
              <a href={ANDROID.apk.url} className={`${buttonClass('secondary', 'md')} mt-5 self-start`} data-testid="open-android">
                <Download aria-hidden className="size-4" />{t('getApp.downloadApk')}
              </a>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted">{t('getApp.soon')}</p>
          )}
        </Card>
        <Card className="flex flex-col p-6">
          <Apple aria-hidden size={22} strokeWidth={1.6} className="text-accent" />
          <h2 className="mt-4 font-semibold">{t('getApp.ios')}</h2>
          <p className="mt-1 text-sm text-muted">{IOS.available ? '' : t('getApp.soon')}</p>
        </Card>
      </section>

      <section className="mt-16">
        <h2 className="font-display text-2xl font-semibold">{t('getApp.whyTitle')}</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {why.map(({ icon: Icon, title, body }) => (
            <div key={title}>
              <Icon aria-hidden size={20} strokeWidth={1.6} className="text-accent" />
              <h3 className="mt-3 font-semibold">{title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="mt-14 flex flex-wrap gap-3">
        <LinkButton href="/download" variant="secondary">{t('getApp.allDownloads')}</LinkButton>
        <LinkButton href="/" variant="ghost">{t('getApp.home')}</LinkButton>
      </div>
    </div>
  );
}
