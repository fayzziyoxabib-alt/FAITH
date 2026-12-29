import { Badge, Card, EmptyState, LinkButton, PageHeader, SectionTitle, StatCard, StatusBadge } from '@/components/ui/primitives';
import { Link, redirect } from '@/i18n/navigation';
import { api } from '@/lib/api';
import { pageContext } from '@/lib/page';
import type { LibraryItem, Order } from '@/lib/types';
import { Greeting } from '@/components/ui/greeting';
import { WorkspaceOpenButton } from '@/components/layout/controls';
import { ROLE_WORKSPACES, type RoleKey } from '@faith/config';
import { Briefcase, Code2, FolderKanban, Gem, Library, Lock, type LucideIcon, Megaphone, Receipt, Sparkles, Store } from 'lucide-react';

const HOME: Record<string, string> = { seller: '/app/seller', creator: '/app/creator', work: '/app/work', freelance: '/app/freelance', brand: '/app/brand', developer: '/app/developer' };

/** Each workspace beyond the personal one, with the onboarding choice that describes it and its icon. */
const WORKSPACES: Record<string, { persona: string; icon: LucideIcon }> = {
  seller: { persona: 'sell', icon: Store }, creator: { persona: 'create', icon: Sparkles }, work: { persona: 'job', icon: Briefcase },
  freelance: { persona: 'services', icon: FolderKanban }, brand: { persona: 'brand', icon: Megaphone }, developer: { persona: 'build', icon: Code2 },
};

type Opportunities = { consent: boolean; items: { kind: string; title: string; href: string; reason: string; matched: string[] }[] };

export default async function DashboardPage() {
  const { t, locale, me, m, d, status, inApp } = await pageContext();
  const home = HOME[me.activeWorkspace];
  if (home) return redirect({ href: home, locale });

  const [orders, library, opportunities] = await Promise.all([
    api<Order[]>('/orders'), api<LibraryItem[]>('/library'), api<Opportunities>('/opportunities'),
  ]);
  const others = me.workspaces.filter((w) => w in WORKSPACES);
  // Roles chosen on a Free plan wait for Pro: show them too, so it is clear why they are not open yet.
  const locked = inApp ? [] : Object.keys(WORKSPACES).filter((w) => !others.includes(w) && me.lockedRoles.some((r) => ROLE_WORKSPACES[r as RoleKey]?.includes(w as never)));
  return (
    <>
      <PageHeader title={<Greeting name={me.profile?.displayName ?? ''} />} description={t('app.home.body')} />
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard icon={<Receipt size={17} strokeWidth={1.7} />} label={t('app.home.orders')} value={orders.length} />
        <StatCard icon={<Library size={17} strokeWidth={1.7} />} label={t('app.home.library')} value={library.length} />
        <StatCard icon={<Gem size={17} strokeWidth={1.7} />} label={t('app.home.plan')} value={t(`app.plans.${me.plan.key}`)} />
      </div>
      {/* Where each of the person's roles lives, so nobody has to find the workspace menu on their own. */}
      <section className="mt-8" data-testid="workspaces">
        <SectionTitle title={t('app.home.workspacesTitle')} action={<Link href="/app/settings#roles" className="text-sm text-muted hover:text-ink">{t('nav.addRole')}</Link>} />
        {others.length + locked.length === 0 ? (
          <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="min-w-0">
              <p className="font-medium">{t('app.home.moreTitle')}</p>
              <p className="mt-1 text-sm text-muted">{t('app.home.moreBody')}</p>
            </div>
            <LinkButton href="/app/settings#roles" variant="secondary" size="sm" arrow>{t('nav.addRole')}</LinkButton>
          </Card>
        ) : (
          <>
            <p className="-mt-1 mb-3 text-sm text-muted">{t('app.home.workspacesBody')}</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[...others, ...locked].map((w) => {
                const { persona, icon: Icon } = WORKSPACES[w]!;
                const isLocked = locked.includes(w);
                return (
                  <Card key={w} className="flex flex-col p-5">
                    <span className="grid size-9 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--neon)_10%,transparent)] text-neon"><Icon size={17} strokeWidth={1.7} /></span>
                    <p className="mt-3 flex items-center gap-2 font-medium">{t(`nav.workspaces.${w}`)}{isLocked && <Badge tone="accent"><Lock size={11} />Pro</Badge>}</p>
                    <p className="mt-1 flex-1 text-sm text-muted">{t(`onboarding.personas.${persona}.body`)}</p>
                    <div className="mt-4">
                      {isLocked
                        ? <LinkButton href="/app/billing" variant="secondary" size="sm" arrow>{t('app.proGate.cta')}</LinkButton>
                        : <WorkspaceOpenButton workspace={w}>{t('app.home.openWorkspace')}</WorkspaceOpenButton>}
                    </div>
                  </Card>
                );
              })}
            </div>
          </>
        )}
      </section>
      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="min-w-0">
          <SectionTitle title={t('app.home.recentOrders')} action={<Link href="/app/orders" className="text-sm text-muted hover:text-ink">{t('common.viewAll')}</Link>} />
          {orders.length === 0 ? (
            <EmptyState title={t('app.home.noOrdersTitle')} description={t('app.home.noOrdersBody')} action={<LinkButton href="/marketplace">{t('cart.browse')}</LinkButton>} />
          ) : (
            <ul className="card divide-y divide-line">
              {orders.slice(0, 5).map((o) => (
                <li key={o.id}>
                  <Link href={`/app/orders/${o.id}`} className="flex items-center justify-between gap-3 p-3.5 text-sm hover:bg-surface-2/50">
                    <span className="min-w-0"><span className="block truncate font-medium">{o.items[0]?.title}</span><span className="text-xs text-muted">{d(o.createdAt)}</span></span>
                    <span className="flex shrink-0 items-center gap-2.5"><StatusBadge status={o.status} label={status(o.status)} />{!inApp && <span className="tabular-nums">{m(o.totalMinor, o.currency)}</span>}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="min-w-0">
          <SectionTitle title={t('app.home.opportunities')} />
          {opportunities.items.length === 0 ? (
            <Card className="p-5 text-sm text-muted">{opportunities.consent ? t('app.home.noOpportunities') : t('app.home.consentOff')}</Card>
          ) : (
            <ul className="card divide-y divide-line">
              {opportunities.items.slice(0, 5).map((o) => (
                <li key={o.href}>
                  <Link href={o.href} className="block p-3.5 text-sm hover:bg-surface-2/50">
                    <span className="font-medium">{o.title}</span>
                    <span className="mt-0.5 block text-xs text-muted">{t(`app.reasons.${o.reason}`, { matched: o.matched.join(', ') })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
