import { pageMetadata } from '@/lib/meta';
import { PostTile } from '@/components/campus/cards';
import { EmptyState, Pagination, cx } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { publicApi } from '@/lib/api';
import type { PostCard } from '@/lib/campus';
import type { Paged } from '@/lib/types';
import { getTranslations } from 'next-intl/server';

const KINDS = ['', 'EVENT', 'COMPETITION', 'NEWS'];

export async function generateMetadata() {
  const t = await getTranslations();
  return pageMetadata('/news', t('campus.newsTitle'), t('campus.newsBody'));
}

/** News, events and competitions from verified universities and organizations. */
export default async function NewsPage({ searchParams }: { searchParams: Promise<{ kind?: string; org?: string; page?: string; upcoming?: string }> }) {
  const sp = await searchParams;
  const kind = KINDS.includes(sp.kind ?? '') ? sp.kind ?? '' : '';
  const org = (sp.org ?? '').slice(0, 100);
  const upcoming = sp.upcoming === '1';
  const page = Math.max(1, Number(sp.page) || 1);
  const qs = (over: Record<string, string>) => {
    const p = new URLSearchParams({ ...(kind ? { kind } : {}), ...(org ? { org } : {}), ...(upcoming ? { upcoming: '1' } : {}), ...over });
    for (const [k, v] of [...p.entries()]) if (!v) p.delete(k);
    const s = p.toString();
    return s ? `?${s}` : '';
  };
  const [t, data] = await Promise.all([getTranslations(), publicApi<Paged<PostCard>>(`/news${qs({ page: String(page) })}`, 30)]);
  return (
    <div className="mx-auto max-w-[92rem] px-4 py-10 sm:px-6 lg:px-8">
      <h1 className="tracking-display text-4xl font-semibold">{t('campus.newsTitle')}</h1>
      <p className="mt-2 max-w-xl text-muted">{t('campus.newsBody')}</p>
      <nav aria-label={t('campus.newsTitle')} className="mt-6 mb-8 flex flex-wrap gap-1.5">
        {KINDS.map((k) => (
          <Link key={k || 'all'} href={`/news${qs({ kind: k, page: '' })}`} className={cx('rounded-full border px-3 py-1 text-sm', kind === k ? 'border-accent bg-accent-soft text-ink' : 'border-line text-muted hover:text-ink')}>
            {k ? t(`campus.kindsPlural.${k}`) : t('campus.all')}
          </Link>
        ))}
        <Link href={`/news${qs({ upcoming: upcoming ? '' : '1', page: '' })}`} className={cx('rounded-full border px-3 py-1 text-sm', upcoming ? 'border-accent bg-accent-soft text-ink' : 'border-line text-muted hover:text-ink')}>{t('campus.upcoming')}</Link>
      </nav>
      {data.items.length === 0 ? <EmptyState title={t('campus.noNews')} /> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{data.items.map((p) => <PostTile key={p.id} post={p} />)}</div>
      )}
      <div className="mt-8">
        <Pagination page={data.page} pages={data.pages} hrefFor={(p) => `/news${qs({ page: String(p) })}`} labels={{ previous: t('common.previous'), next: t('common.next'), page: t('common.pagination') }} />
      </div>
    </div>
  );
}
