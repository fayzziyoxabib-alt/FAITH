import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import '@fontsource-variable/onest/index.css';
import '@fontsource-variable/alexandria/index.css';
import '@fontsource-variable/google-sans-flex/opsz.css';
import '../globals.css';
import { NavProgress, PointerFx } from '@/components/motion/fx';
import { LiquidLens } from '@/components/motion/liquid-lens';
import { Toaster } from '@/components/ui/client';
import { SupportWidget } from '@/components/support/widget';
import { routing } from '@/i18n/routing';
import { RTL_LOCALES, Locale } from '@faith/config';
import type { Metadata, Viewport } from 'next';
import { CurrencyProvider } from '@/components/money/currency';
import { SHARE_IMAGE } from '@/lib/meta';
import { SITE } from '@/lib/site';
import { getDisplayCurrency, getRates } from '@/lib/currency';
import { isInApp } from '@/lib/in-app';
import { hasLocale, NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Suspense, type ReactNode } from 'react';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale });
  return {
    metadataBase: new URL(SITE),
    title: { default: `FAITH: ${t('brand.philosophy')}`, template: '%s · FAITH' },
    description: t('brand.vision'),
    icons: { icon: '/icons/favicon-32.png', apple: '/icons/apple-touch-icon.png' },
    // Each page's other languages are announced by the middleware in the Link header.
    openGraph: { siteName: 'FAITH', type: 'website', images: [SHARE_IMAGE] },
    twitter: { card: 'summary_large_image', images: [SHARE_IMAGE.url] },
  };
}

export const viewport: Viewport = {
  themeColor: '#000000',
};

/** Runs before paint. FAITH is black by default; light is an explicit choice, kept per device. */
const themeScript = `(function(){try{var s=localStorage.getItem('faith-theme');document.documentElement.dataset.theme=s==='light'?'light':'dark'}catch(e){document.documentElement.dataset.theme='dark'}})()`;

/** Same moment: motion follows the system's reduce-motion setting unless the visitor chose otherwise. */
const motionScript = `(function(){var m='auto';try{var v=localStorage.getItem('faith-motion');if(v==='on'||v==='off')m=v}catch(e){}var os=window.matchMedia('(prefers-reduced-motion: reduce)').matches;var r=document.documentElement;r.dataset.motion=m;r.dataset.reduced=String(m==='off'||(m==='auto'&&os))})()`;

const CLIENT_NAMESPACES = ['common', 'errors', 'status', 'nav', 'currency', 'support'] as const;

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const messages = await getMessages();
  const clientMessages = Object.fromEntries(CLIENT_NAMESPACES.map((n) => [n, messages[n]]));
  // The apps show no prices, so no rates to convert them. The chat explains how to pay; the apps have a support form of their own.
  const inApp = await isInApp();
  const [rates, display] = await Promise.all([inApp ? null : getRates(), getDisplayCurrency(locale)]);
  return (
    <html lang={locale} data-theme="dark" dir={RTL_LOCALES.includes(locale as Locale) ? 'rtl' : 'ltr'} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <script dangerouslySetInnerHTML={{ __html: motionScript }} />
      </head>
      <body>
        <NextIntlClientProvider messages={clientMessages}>
          <Suspense fallback={null}><NavProgress /></Suspense>
          <PointerFx />
          <LiquidLens />
          <CurrencyProvider display={display} rates={rates?.rates ?? {}} asOf={rates?.asOf ?? null}>{children}</CurrencyProvider>
          <Toaster />
          {!inApp && <SupportWidget />}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
