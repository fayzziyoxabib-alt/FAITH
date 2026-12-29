import { OrgLogo, PostTile, VideoTile } from '@/components/campus/cards';
import { ProductCardView } from '@/components/commerce/product-card';
import { Badge, LinkButton, SectionTitle } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { api } from '@/lib/api';
import { freeOnly, unsold } from '@/lib/app-gate';
import type { OrgBrandRow, PostCard, VideoCard } from '@/lib/campus';
import { ApiError } from '@/lib/errors';
import { fileUrl, money } from '@/lib/format';
import { isInApp } from '@/lib/in-app';
import type { ProductCard } from '@/lib/types';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { Globe, Mail, MapPin, Phone, ShieldCheck } from 'lucide-react';

type Course = {
  slug: string; title: string; summary: string | null; level: string | null; membersFree: boolean;
  product: { priceFromMinor: string; currency: string } | null; creator: { profile: { displayName: string } | null }; _count: { enrollments: number };
};
type Org = OrgBrandRow & {
  member: boolean; counts: { teachers: number; students: number; staff: number };
  courses: Course[]; posts: PostCard[]; videos: VideoCard[]; products: ProductCard[];
};

async function load(slug: string) {
  try {
    return await api<Org>(`/directory/${encodeURIComponent(slug)}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const org = await load(slug).catch(() => null);
  return org ? { title: org.name, description: org.tagline ?? org.about?.slice(0, 160) ?? undefined } : {};
}

const SOCIAL_URL: Record<string, (v: string) => string> = {
  telegram: (v) => (v.startsWith('http') ? v : `https://t.me/${v.replace(/^@/, '')}`),
  instagram: (v) => (v.startsWith('http') ? v : `https://instagram.com/${v.replace(/^@/, '')}`),
  youtube: (v) => (v.startsWith('http') ? v : `https://youtube.com/@${v.replace(/^@/, '')}`),
  linkedin: (v) => (v.startsWith('http') ? v : `https://linkedin.com/company/${v}`),
  facebook: (v) => (v.startsWith('http') ? v : `https://facebook.com/${v}`),
  x: (v) => (v.startsWith('http') ? v : `https://x.com/${v.replace(/^@/, '')}`),
};

/** An organization's public page: who it is, how to reach it, and what it teaches, runs and sells. */
export default async function OrgPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [t, locale, all, inApp] = await Promise.all([getTranslations(), getLocale(), load(slug), isInApp()]);
  if (!all) notFound();
  const org: Org = inApp ? { ...all, courses: unsold(all.courses), videos: unsold(all.videos), products: freeOnly(all.products) } : all;
  const socials = Object.entries(org.socials ?? {}).filter(([k, v]) => v && SOCIAL_URL[k]);
  return (
    <div className="pb-16">
      <div className="relative h-48 overflow-hidden border-b border-line sm:h-64">
        {org.coverKey
          ? <img src={fileUrl(org.coverKey)} alt="" className="h-full w-full object-cover" />
          : <div aria-hidden className="h-full w-full bg-[radial-gradient(60%_120%_at_30%_0%,color-mix(in_srgb,var(--neon)_18%,transparent),transparent)]" />}
      </div>
      <div className="mx-auto max-w-[92rem] px-4 sm:px-6 lg:px-8">
        <div className="-mt-10 flex flex-wrap items-end gap-4">
          <OrgLogo name={org.name} logoKey={org.logoKey} size={96} className="rounded-2xl border-4 border-[var(--bg)]" />
          <div className="min-w-0 flex-1 pb-1">
            <h1 className="flex items-center gap-2 text-3xl font-semibold">
              <span className="truncate">{org.name}</span>
              {org.verifiedAt && <ShieldCheck size={22} className="shrink-0 text-neon" aria-label={t('campus.verified')} />}
            </h1>
            <p className="text-sm text-muted">{t(`campus.org.types.${org.type}`)}{org.legalName ? ` · ${org.legalName}` : ''}{org.foundedYear ? ` · ${t('campus.since', { year: org.foundedYear })}` : ''}</p>
          </div>
          <div className="flex flex-wrap gap-2 pb-1">
            {org.member && <Badge tone="positive">{t('campus.youAreMember')}</Badge>}
            {org.products.length > 0 && <LinkButton href={`/orgs/${org.slug}/catalog`} variant="secondary" size="sm">{t('campus.catalog')}</LinkButton>}
            <LinkButton href={`/news?org=${org.slug}`} variant="secondary" size="sm">{t('campus.news')}</LinkButton>
          </div>
        </div>

        <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_20rem]">
          <div className="min-w-0 space-y-10">
            {(org.tagline || org.about) && (
              <section>
                {org.tagline && <p className="text-lg font-medium">{org.tagline}</p>}
                {org.about && <p className="mt-2 leading-relaxed whitespace-pre-wrap text-muted">{org.about}</p>}
              </section>
            )}
            {org.courses.length > 0 && (
              <section>
                <SectionTitle title={t('campus.courses')} />
                <div className="grid gap-3 sm:grid-cols-2">
                  {org.courses.map((c) => (
                    <Link key={c.slug} href={`/courses/${c.slug}`} className="card hover-depth flex flex-col gap-1.5 p-4">
                      <span className="font-medium">{c.title}</span>
                      {c.summary && <span className="line-clamp-2 text-sm text-muted">{c.summary}</span>}
                      <span className="mt-auto flex flex-wrap items-center gap-2 pt-2 text-xs text-subtle">
                        <span>{c.creator.profile?.displayName}</span>
                        <span>· {t('campus.learners', { n: c._count.enrollments })}</span>
                        <span className="ms-auto">
                          {c.membersFree && <Badge tone="positive">{t('campus.freeForMembers')}</Badge>}
                          {!c.membersFree && (c.product ? money(c.product.priceFromMinor, c.product.currency, locale) : t('campus.free'))}
                        </span>
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            )}
            {org.posts.length > 0 && (
              <section>
                <SectionTitle title={t('campus.newsAndEvents')} action={<Link href={`/news?org=${org.slug}`} className="text-sm text-muted hover:text-ink">{t('common.viewAll')}</Link>} />
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{org.posts.map((p) => <PostTile key={p.id} post={p} />)}</div>
              </section>
            )}
            {org.videos.length > 0 && (
              <section>
                <SectionTitle title={t('campus.videosSection')} />
                <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{org.videos.map((v) => <VideoTile key={v.id} video={v} />)}</div>
              </section>
            )}
            {org.products.length > 0 && (
              <section>
                <SectionTitle title={t('campus.fromMembers')} action={<Link href={`/orgs/${org.slug}/catalog`} className="text-sm text-muted hover:text-ink">{t('common.viewAll')}</Link>} />
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{org.products.map((p) => <ProductCardView key={p.id} product={p} />)}</div>
              </section>
            )}
          </div>

          <aside className="space-y-4">
            <div className="card grid grid-cols-3 gap-2 p-4 text-center">
              <span><span className="block text-xl font-semibold tabular-nums">{org.counts.students}</span><span className="text-xs text-muted">{t('campus.stats.students')}</span></span>
              <span><span className="block text-xl font-semibold tabular-nums">{org.counts.teachers}</span><span className="text-xs text-muted">{t('campus.stats.teachers')}</span></span>
              <span><span className="block text-xl font-semibold tabular-nums">{org.courses.length}</span><span className="text-xs text-muted">{t('campus.stats.courses')}</span></span>
            </div>
            <div className="card space-y-2.5 p-4 text-sm">
              <p className="eyebrow">{t('campus.contacts')}</p>
              {org.website && <a href={org.website} target="_blank" rel="noreferrer" className="flex items-center gap-2 break-all hover:text-neon"><Globe size={15} className="shrink-0" />{org.website.replace(/^https?:\/\//, '')}</a>}
              {org.domain && org.domainVerifiedAt && <p className="flex items-center gap-2 text-xs text-positive"><ShieldCheck size={13} />{t('campus.domainProven', { domain: org.domain })}</p>}
              {org.email && <a href={`mailto:${org.email}`} className="flex items-center gap-2 break-all hover:text-neon"><Mail size={15} className="shrink-0" />{org.email}</a>}
              {org.phone && <a href={`tel:${org.phone.replace(/[^+\d]/g, '')}`} className="flex items-center gap-2 hover:text-neon"><Phone size={15} className="shrink-0" />{org.phone}</a>}
              {(org.address || org.city) && <p className="flex items-start gap-2 text-muted"><MapPin size={15} className="mt-0.5 shrink-0" />{[org.address, org.city, org.country].filter(Boolean).join(', ')}</p>}
              {socials.length > 0 && (
                <p className="flex flex-wrap gap-1.5 pt-1">
                  {socials.map(([k, v]) => <a key={k} href={SOCIAL_URL[k]!(v!)} target="_blank" rel="noreferrer" className="rounded-md border border-line px-2 py-0.5 text-xs hover:border-accent">{t(`campus.org.social.${k}`)}</a>)}
                </p>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
