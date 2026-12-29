import { pageMetadata } from '@/lib/meta';
import { VideoTile } from '@/components/campus/cards';
import { EmptyState, Pagination, fieldClass } from '@/components/ui/primitives';
import { publicApi } from '@/lib/api';
import { unsold } from '@/lib/app-gate';
import type { VideoCard } from '@/lib/campus';
import { isInApp } from '@/lib/in-app';
import type { Paged } from '@/lib/types';
import { getTranslations } from 'next-intl/server';
import { Search } from 'lucide-react';

type Row = VideoCard & { owner: { profile: { displayName: string; username: string } | null }; org: { name: string; slug: string } | null };

export async function generateMetadata() {
  const t = await getTranslations();
  return pageMetadata('/videos', t('seo.videos.title'), t('seo.videos.description'));
}

/** Public videos from people and organizations on FAITH: lectures, lessons, talks. */
export default async function VideosPage({ searchParams }: { searchParams: Promise<{ page?: string; q?: string }> }) {
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const q = (sp.q ?? '').slice(0, 80);
  const inApp = await isInApp();
  const [t, data] = await Promise.all([
    getTranslations(),
    publicApi<Paged<Row>>(`/videos?page=${page}&pageSize=24${inApp ? '&free=1' : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`, 30),
  ]);
  const items = inApp ? unsold(data.items) : data.items;
  return (
    <div className="mx-auto max-w-[92rem] px-4 py-10 sm:px-6 lg:px-8">
      <h1 className="tracking-display text-4xl font-semibold">{t('campus.videosTitle')}</h1>
      <p className="mt-2 mb-6 max-w-xl text-muted">{t('campus.videosBody')}</p>
      <form className="mb-8 flex max-w-md gap-2" action="">
        <label htmlFor="videos-q" className="sr-only">{t('campus.search')}</label>
        <input id="videos-q" name="q" defaultValue={q} placeholder={t('campus.searchVideos')} className={fieldClass.input} />
        <button type="submit" className="fx-btn fx-secondary fx-md" aria-label={t('campus.search')}><Search size={15} /></button>
      </form>
      {items.length === 0 ? <EmptyState title={t('campus.noVideos')} /> : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((v) => <VideoTile key={v.id} video={v} sub={v.org?.name ?? v.owner.profile?.displayName} />)}
        </div>
      )}
      <div className="mt-8">
        <Pagination
          page={data.page} pages={data.pages}
          hrefFor={(p) => `/videos?page=${p}${q ? `&q=${encodeURIComponent(q)}` : ''}`}
          labels={{ previous: t('common.previous'), next: t('common.next'), page: t('common.pagination') }}
        />
      </div>
    </div>
  );
}
