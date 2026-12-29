import { Link } from '@/i18n/navigation';
import { getMe } from '@/lib/api';
import { isInApp } from '@/lib/in-app';
import { Download, Menu } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { FaithLockup, FaithLogo, FaithWordmark } from '../ui/logo';
import { LinkButton } from '../ui/primitives';
import { MobileNavigation, NavLinks, NavScrollFrame } from './mobile-nav';
import { CurrencySwitcher } from '../money/currency';
import { PaymentMarks } from '../payments/marks';
import { CartLink, CommandPalette, LocaleSwitcher, MotionToggle, NotificationLink, ThemeToggle, UserAvatarMenu } from './controls';
import { MessageAlerts } from '../live/alerts';

export async function PrimaryNavigation({ overlay = false }: { overlay?: boolean }) {
  const [t, me, inApp] = await Promise.all([getTranslations(), getMe(), isInApp()]);
  const links = [
    // Courses and services lead: they are what FAITH is for. Products follow.
    { href: '/courses', label: t('nav.courses') }, { href: '/services', label: t('nav.services') }, { href: '/marketplace', label: t('nav.marketplace') },
    // Universities replace apps in the bar (apps stay in the footer and the command palette).
    { href: '/jobs', label: t('nav.jobs') }, { href: '/rewards', label: t('nav.rewards') }, { href: '/orgs', label: t('nav.orgs') },
    ...(inApp ? [] : [{ href: '/pricing', label: t('nav.pricing') }]),
    // The narrowest bars have no room for an eighth link; the footer has it there.
    { href: '/about', label: t('nav.about'), wideOnly: true },
  ];
  return (
    <NavScrollFrame overlay={overlay}>
      <nav aria-label={t('nav.primary')} className="mx-auto flex h-15 max-w-[92rem] items-center gap-3 px-3 sm:gap-5 sm:px-6 lg:px-8 xl:gap-2 min-[100rem]:max-w-[100rem] min-[100rem]:gap-5">
        <Link href="/" aria-label={t('nav.home')} className="flex shrink-0"><FaithLogo compact /></Link>
        <NavLinks links={links} />
        {/* The Windows app, one click from every public page (same width rule as the links: wide screens only). */}
        {/* Narrower rows would squeeze the links: icon only from 1360px, with its label from 1600px.
            Kazakh and Spanish labels are longest, so there it waits for 1440px. Below xl it sits in the mobile menu;
            the footer links it everywhere. */}
        {!inApp && <LinkButton href="/download" size="sm" variant="secondary" aria-label={t('nav.download')} title={t('nav.download')} className="hidden shrink-0 min-[1360px]:inline-flex max-[1439px]:[:lang(kk)_&]:hidden max-[1439px]:[:lang(es)_&]:hidden" data-testid="nav-download">
          <Download aria-hidden size={15} strokeWidth={1.8} /><span className="hidden min-[1600px]:inline">{t('nav.downloadShort')}</span>
        </LinkButton>}
        <div className="ms-auto flex items-center gap-1">
          <CommandPalette />
          {!inApp && <CurrencySwitcher persist={!!me} />}
          <LocaleSwitcher persist={!!me} />
          <MotionToggle className="hidden sm:grid" />
          <ThemeToggle className="hidden sm:grid" />
          {me ? (
            <>
              {!inApp && <CartLink count={me.cartCount} label={t('nav.cart')} />}
              <span className="hidden sm:block"><NotificationLink count={me.unreadNotifications} label={t('nav.notifications')} /></span>
              <span className="ms-1.5"><UserAvatarMenu name={me.profile?.displayName ?? me.email} email={me.email} isStaff={me.permissions.includes('admin.access')} billing={!inApp} /></span>
              <MessageAlerts meId={me.id} callLabel={t('live.dm.call')} />
            </>
          ) : (
            <>
              <Link href="/login" className="hidden rounded-full px-3 py-1.5 text-sm text-muted transition-colors hover:text-ink sm:block">{t('nav.login')}</Link>
              <LinkButton href="/register" size="sm" arrow className="ms-1 hidden sm:inline-flex">{t('nav.register')}</LinkButton>
            </>
          )}
          <MobileNavigation
            label={t('nav.menu')} closeLabel={t('common.close')} icon={<Menu size={19} strokeWidth={1.7} />}
            links={[...links, { href: '/news', label: t('nav.news') }, { href: '/videos', label: t('nav.videos') }, ...(inApp ? [] : [{ href: '/download', label: t('nav.download') }]), ...(me ? [{ href: '/app', label: t('nav.dashboard') }] : [{ href: '/login', label: t('nav.login') }, { href: '/register', label: t('nav.register') }])]}
          />
        </div>
      </nav>
    </NavScrollFrame>
  );
}

export async function Footer() {
  const [t, inApp] = await Promise.all([getTranslations(), isInApp()]);
  const columns = [
    { title: t('footer.platform'), links: [['/courses', t('nav.courses')], ['/orgs', t('nav.orgs')], ['/news', t('nav.news')], ['/videos', t('nav.videos')], ['/services', t('nav.services')], ['/marketplace', t('nav.marketplace')], ['/jobs', t('nav.jobs')], ['/rewards', t('nav.rewards')], ['/creators', t('nav.creators')], ['/leaderboard', t('nav.leaderboard')]] },
    { title: t('footer.build'), links: [['/developers', t('nav.developers')], ['/apps', t('nav.apps')], ...(inApp ? [] : [['/pricing', t('nav.pricing')]]), ['/explore', t('nav.explore')], ...(inApp ? [] : [['/download', t('nav.download')]])] },
    { title: t('footer.company'), links: [['/about', t('nav.about')], ['/about#founder', t('nav.founder')], ['/help', t('nav.help')], ['/terms', t('nav.terms')], ['/privacy', t('nav.privacy')], ['/delete-account', t('nav.deleteAccount')]] },
  ];
  return (
    <footer className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(50%_100%_at_50%_0%,color-mix(in_srgb,var(--neon)_9%,transparent),transparent)]" />
      <div className="relative mx-auto grid max-w-[92rem] gap-10 px-4 py-16 sm:px-6 md:grid-cols-[1.4fr_repeat(3,1fr)] lg:px-8">
        <div>
          <FaithLockup height={44} />
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted">{t('brand.vision')}</p>
          {!inApp && <PaymentMarks className="mt-6" size="sm" label={t('footer.payments')} />}
        </div>
        {columns.map((c) => (
          <nav key={c.title} aria-label={c.title}>
            <p className="eyebrow mb-4">{c.title}</p>
            <ul className="space-y-2.5">
              {c.links.map(([href, label]) => <li key={href}><Link href={href!} className="text-sm text-muted transition-colors hover:text-neon">{label}</Link></li>)}
            </ul>
          </nav>
        ))}
      </div>
      {/* The official wordmark, large and fading into the page; the artwork itself is untouched. */}
      <div aria-hidden className="pointer-events-none relative flex justify-center px-4 pt-6 opacity-[0.2] select-none [mask-image:linear-gradient(180deg,#000_25%,transparent_100%)]">
        <FaithWordmark height={161} className="h-auto w-[min(90vw,60rem)]" />
      </div>
      <div className="relative">
        <div className="mx-auto flex max-w-[92rem] flex-wrap justify-between gap-x-8 gap-y-1 px-4 py-5 font-mono text-[0.7rem] tracking-wide text-subtle sm:px-6 lg:px-8">
          <p>{t('brand.tagline')}</p>
          <p>© {new Date().getFullYear()} FAITH Agency Group</p>
        </div>
      </div>
    </footer>
  );
}
