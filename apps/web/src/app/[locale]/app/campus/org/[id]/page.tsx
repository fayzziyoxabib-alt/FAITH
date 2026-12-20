import { OrgLogo } from '@/components/campus/cards';
import { AccessSteps } from '@/components/campus/access-steps';
import { DomainPanel, JoinCodePanel, OrgBrandForm, Panel, type OrgBrand } from '@/components/campus/org';
import { ImageSlot } from '@/components/commerce/image-slot';
import { Badge, Breadcrumbs, LinkButton, PageHeader, StatCard, StatusBadge } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { ORG_MANAGERS, type OrgBrandRow } from '@/lib/campus';
import { pageContext } from '@/lib/page';
import { ShieldAlert, ShieldCheck } from 'lucide-react';

type Manage = OrgBrandRow & OrgBrand & {
  joinCode: string | null; domainToken: string | null; myRole: string; campus: boolean;
  counts: { members: Record<string, number>; courses: number; posts: number; videos: number };
  verification: { id: string; status: string; decisionNote: string | null; createdAt: string; decidedAt: string | null } | null;
};

/** Running the organization: its status with FAITH, its brand, pictures, domain and join code. */
export default async function ManageOrganization({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t, d, status } = await pageContext();
  const org = await api<Manage>(`/orgs/${id}/manage`);
  const manager = ORG_MANAGERS.includes(org.myRole);
  const people = Object.values(org.counts.members).reduce((a, n) => a + n, 0);
  const students = (org.counts.members.STUDENT ?? 0) + (org.counts.members.MEMBER ?? 0);
  const teachers = (org.counts.members.TEACHER ?? 0) + (org.counts.members.MANAGER ?? 0);

  return (
    <>
      <Breadcrumbs label={t('campus.title')} items={[{ label: t('campus.title'), href: '/app/campus' }, { label: org.name }]} />
      <PageHeader
        title={<span className="flex items-center gap-3"><OrgLogo name={org.name} logoKey={org.logoKey} size={44} />{org.name}</span>}
        description={`${t(`campus.org.types.${org.type}`)} · ${t(`campus.org.roles.${org.myRole}`)}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {org.status === 'VERIFIED' && <LinkButton href={`/orgs/${org.slug}`} variant="ghost" size="sm">{t('campus.publicPage')}</LinkButton>}
            <LinkButton href={`/app/campus/org/${org.id}/people`} variant="secondary" size="sm">{t('campus.peopleTitle')}</LinkButton>
            <LinkButton href={`/app/campus/org/${org.id}/posts`} variant="secondary" size="sm">{t('campus.manageNews')}</LinkButton>
          </div>
        }
      />

      <div className="mb-6">
        {org.status === 'VERIFIED' ? (
          <p className="flex items-center gap-2 rounded-2xl border border-positive/40 p-4 text-sm"><ShieldCheck size={18} className="text-positive" />{t('campus.verifiedNote', { date: d(org.verifiedAt) })}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-warning/40 p-4 text-sm">
            <ShieldAlert size={18} className="text-warning" />
            <span className="flex-1">
              <span className="flex items-center gap-2 font-medium">{t('campus.statusLabel')} <StatusBadge status={org.status} label={status(org.status)} /></span>
              <span className="mt-1 block text-muted">
                {org.status === 'PENDING' ? t('campus.pendingNote') : org.status === 'REJECTED' ? t('campus.rejectedNote', { note: org.verification?.decisionNote ?? '—' }) : t('campus.unverifiedNote')}
              </span>
            </span>
            {manager && org.status !== 'PENDING' && <LinkButton href={`/app/campus/org/${org.id}/verify`} size="sm">{t('campus.verifyNow')}</LinkButton>}
          </div>
        )}
      </div>

      {manager && <AccessSteps orgId={org.id} />}

      <div className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label={t('campus.stats.people')} value={people} />
        <StatCard label={t('campus.stats.students')} value={students} />
        <StatCard label={t('campus.stats.teachers')} value={teachers} />
        <StatCard label={t('campus.stats.courses')} value={org.counts.courses} />
        <StatCard label={t('campus.stats.posts')} value={org.counts.posts} hint={<Badge>{t('campus.stats.videos', { n: org.counts.videos })}</Badge>} />
      </div>

      {manager && (
        <div className="space-y-6">
          {org.campus && org.status === 'VERIFIED' && (
            <Panel title={t('campus.org.joinTitle')} description={t('campus.org.joinBody')}>
              <JoinCodePanel orgId={org.id} code={org.joinCode} />
            </Panel>
          )}
          <Panel title={t('campus.org.picturesTitle')}>
            <div className="grid gap-6 sm:grid-cols-[auto_1fr]">
              <ImageSlot endpoint={`/orgs/${org.id}/logo`} current={org.logoKey} label={t('campus.org.logo')} upload={t('campus.org.upload')} remove={t('campus.org.remove')} />
              <ImageSlot endpoint={`/orgs/${org.id}/cover`} current={org.coverKey} label={t('campus.org.cover')} upload={t('campus.org.upload')} remove={t('campus.org.remove')} shape="wide" />
            </div>
          </Panel>
          <Panel title={t('campus.org.detailsTitle')} description={t('campus.org.detailsBody')}>
            <OrgBrandForm org={org} />
          </Panel>
          <Panel title={t('campus.org.domainTitle')} description={t('campus.org.domainBody')}>
            <DomainPanel orgId={org.id} domain={org.domain} token={org.domainToken} verifiedAt={org.domainVerifiedAt} />
          </Panel>
        </div>
      )}
    </>
  );
}
