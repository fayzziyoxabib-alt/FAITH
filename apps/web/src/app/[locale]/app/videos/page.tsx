import { AppWall, needsApp } from '@/components/apps/app-wall';
import { VideoTile } from '@/components/campus/cards';
import { VideoUpload } from '@/components/campus/videos';
import { ActionButton, FormDialog } from '@/components/ui/client';
import { toMajorString } from '@faith/money';
import { Badge, Card, EmptyState, LinkButton, PageHeader, SectionTitle } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { ORG_EDITORS, type MyOrg, type VideoCard } from '@/lib/campus';
import { pageContext } from '@/lib/page';

type Mine = VideoCard & { visibility: string; status: string; description: string; orgId: string | null; commentsOn: boolean; org: { name: string; slug: string } | null };

export async function generateMetadata() {
  const { t } = await pageContext();
  return { title: t('campus.myVideos') };
}

/** A person's own videos: publishing a new one, and changing or removing what is there. */
export default async function MyVideos() {
  const { t, me } = await pageContext();
  const [videos, orgs, wall] = await Promise.all([api<Mine[]>('/me/videos'), api<MyOrg[]>('/orgs/mine'), needsApp(me)]);
  const maySell = me.permissions.includes('product.manage');
  const channels = orgs.filter((o) => o.status === 'VERIFIED' && ORG_EDITORS.includes(o.memberRole)).map((o) => ({ id: o.id, name: o.name }));
  // The API's own rule: Pro, campus teachers and staff publish; an organization's editors do for it.
  const mayPublish = me.pro || channels.length > 0 || me.permissions.includes('course.manage') || me.permissions.includes('admin.access');
  return (
    <>
      <PageHeader title={t('campus.myVideos')} description={t('campus.myVideosBody')} />
      {!mayPublish ? (
        <div className="mb-10" data-testid="video-pro-gate">
          <EmptyState
            title={t('app.proGate.title', { role: t('campus.uploadVideo') })} description={t('app.proGate.body')}
            action={<LinkButton href="/app/billing" variant="primary" size="md" arrow>{t('app.proGate.cta')}</LinkButton>}
          />
        </div>
      ) : wall ? <AppWall next="/app/videos" className="mb-10" /> : (
        <Card className="mb-10 p-5 sm:p-6">
          <SectionTitle title={t('campus.uploadVideo')} />
          <VideoUpload orgs={channels} maySell={maySell} />
        </Card>
      )}
      <SectionTitle title={t('campus.published')} />
      {videos.length === 0 ? <EmptyState title={t('campus.noVideos')} /> : (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {videos.map((v) => (
            <div key={v.id} className="space-y-2">
              <VideoTile video={v} sub={v.org?.name} />
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone={v.product ? 'accent' : 'neutral'}>{v.product ? t('campus.videos.paid') : t('campus.videos.free')}</Badge>
                <Badge>{t(`campus.videos.vis.${v.visibility}`)}</Badge>
                {v.status !== 'VISIBLE' && <Badge tone="warning">{t(`campus.videoStatus.${v.status}`)}</Badge>}
                <span className="ms-auto flex gap-1">
                  <FormDialog
                    trigger={t('campus.editVideo')} title={t('campus.editVideo')} endpoint={`/videos/${v.id}`} method="PATCH" submitLabel={t('campus.save')} triggerVariant="ghost"
                    fields={[
                      { name: 'title', label: t('campus.videos.title'), required: true, defaultValue: v.title },
                      { name: 'description', label: t('campus.videos.description'), type: 'textarea', defaultValue: v.description },
                      {
                        name: 'visibility', label: t('campus.videos.visibility'), type: 'select', required: true, defaultValue: v.visibility,
                        options: ['PUBLIC', 'UNLISTED', ...(v.orgId ? ['MEMBERS'] : [])].map((x) => ({ value: x, label: t(`campus.videos.vis.${x}`) })),
                      },
                      ...(v.product ? [{ name: 'priceMinor', label: t('campus.videos.price', { currency: v.product.currency }), type: 'money' as const, currency: v.product.currency, required: true, defaultValue: toMajorString(BigInt(v.product.priceFromMinor), v.product.currency) }] : []),
                      { name: 'commentsOn', label: t('campus.videos.commentsOn'), type: 'checkbox', defaultValue: v.commentsOn },
                    ]}
                  />
                  {v.product && (
                    <ActionButton
                      endpoint={`/videos/${v.id}`} method="PATCH" body={{ priceMinor: null }} variant="ghost" label={t('campus.videos.makeFree')} success={t('common.saved')}
                      confirm={{ title: t('campus.videos.makeFree'), body: t('campus.videos.makeFreeBody') }}
                    />
                  )}
                  <ActionButton
                    endpoint={`/videos/${v.id}`} method="DELETE" variant="ghost" label={t('campus.deleteVideo')}
                    confirm={{ title: t('campus.deleteVideo'), body: t('campus.deleteVideoBody'), danger: true }}
                  />
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
