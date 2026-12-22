import { pageMetadata } from '@/lib/meta';
import { ORG_TYPES } from '@faith/config';
import { OrgLogo } from '@/components/campus/cards';
import { Badge, EmptyState, LinkButton, cx, fieldClass } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { publicApi } from '@/lib/api';
import type { OrgBrandRow } from '@/lib/campus';
import { getTranslations } from 'next-intl/server';
import { MapPin, Search, ShieldCheck } from 'lucide-react';

type Row = OrgBrandRow & { _count: { members: number; courses: number } };
// Every kind of organization, from the one list the rest of FAITH uses.
const TYPES = ['', ...ORG_TYPES];

export async function generateMetadata() {
  const t = await getTranslations();
  return pageMetadata('/orgs', t('seo.orgs.title'), t('seo.orgs.description'));
}

/** Organizations FAITH has verified: universities, learning centres and companies. */
export default async function Directory({ searchParams }: { searchParams: Promise<{ type?: string; q?: string }> }) {
  const sp = await searchParams;
  const type = TYPES.includes(sp.type ?? '') ? sp.type ?? '' : '';
  const q = (sp.q ?? '').slice(0, 80);
  const query = new URLSearchParams({ ...(type ? { type } : {}), ...(q ? { q } : {}) }).toString();
  const [t, rows] = await Promise.all([getTranslations(), publicApi<Row[]>(`/directory${query ? `?${query}` : ''}`, 60)]);
  return (
    <div className="mx-auto max-w-[92rem] px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="tracking-display text-4xl font-semibold">{t('campus.directoryTitle')}</h1>
          <p className="mt-2 max-w-xl text-muted">{t('campus.directoryBody')}</p>
        </div>
        <LinkButton href="/app/campus/register" variant="secondary" size="sm" arrow>{t('campus.register')}</LinkButton>
      </div>
      <nav aria-label={t('campus.org.type')} className="mt-6 flex flex-wrap gap-1.5">
        {TYPES.map((k) => (
          <Link key={k || 'all'} href={`/orgs${k ? `?type=${k}` : ''}`} className={cx('rounded-full border px-3 py-1 text-sm', type === k ? 'border-accent bg-accent-soft text-ink' : 'border-line text-muted hover:text-ink')}>
            {k ? t(`campus.org.typesPlural.${k}`) : t('campus.all')}
          </Link>
        ))}
      </nav>
      <form className="mt-4 mb-8 flex max-w-md gap-2" action="">
        {type && <input type="hidden" name="type" value={type} />}
        <label htmlFor="orgs-q" className="sr-only">{t('campus.search')}</label>
        <input id="orgs-q" name="q" defaultValue={q} placeholder={t('campus.searchOrgs')} className={fieldClass.input} />
        <button type="submit" className="fx-btn fx-secondary fx-md" aria-label={t('campus.search')}><Search size={15} /></button>
      </form>
      {rows.length === 0 ? <EmptyState title={t('campus.noOrgs')} description={t('campus.noOrgsBody')} /> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((o) => (
            <Link key={o.id} href={`/orgs/${o.slug}`} className="card hover-depth flex flex-col gap-3 p-5" data-testid="org-card">
              <span className="flex items-center gap-3">
                <OrgLogo name={o.name} logoKey={o.logoKey} size={48} />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 font-semibold"><span className="truncate">{o.name}</span><ShieldCheck size={15} className="shrink-0 text-neon" aria-label={t('campus.verified')} /></span>
                  <span className="block text-xs text-muted">{t(`campus.org.types.${o.type}`)}</span>
                </span>
              </span>
              {o.tagline && <span className="line-clamp-2 text-sm text-muted">{o.tagline}</span>}
              <span className="mt-auto flex flex-wrap items-center gap-2 text-xs text-subtle">
                {o.city && <span className="flex items-center gap-1"><MapPin size={12} />{o.city}</span>}
                <Badge>{t('campus.membersCount', { n: o._count.members })}</Badge>
                {o._count.courses > 0 && <Badge>{t('campus.coursesCount', { n: o._count.courses })}</Badge>}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
