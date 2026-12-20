import { SITE } from '@/lib/site';
import { MemberRoleSelect, Panel, RemoveMemberButton } from '@/components/campus/org';
import { ResetPasswordButton, StudentsImport } from '@/components/campus/people';
import { FormDialog } from '@/components/ui/client';
import { Badge, Breadcrumbs, DataTable, EmptyState, PageHeader, cx, fieldClass } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { ORG_MANAGERS } from '@/lib/campus';
import { pageContext } from '@/lib/page';
import { Search } from 'lucide-react';

type Member = {
  userId: string; role: string; studentNumber: string | null; department: string | null; group: string | null; title: string | null; createdAt: string;
  name: string; username: string; managed: boolean; firstLoginPending: boolean; lastSeenAt: string | null;
};
type Org = { id: string; name: string; slug: string; status: string; campus: boolean; myRole: string };

const FILTERS = ['', 'STUDENT', 'TEACHER', 'MANAGER', 'ADMIN', 'MEMBER', 'OWNER'];

/** The organization's people: students, teachers and staff; student logins made in bulk. */
export default async function OrgPeople({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ role?: string; q?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { t, d, locale } = await pageContext();
  const role = FILTERS.includes(sp.role ?? '') ? sp.role ?? '' : '';
  const q = (sp.q ?? '').slice(0, 80);
  const query = new URLSearchParams({ ...(role ? { role } : {}), ...(q ? { q } : {}) }).toString();
  const [org, members] = await Promise.all([api<Org>(`/orgs/${id}/manage`), api<Member[]>(`/orgs/${id}/members${query ? `?${query}` : ''}`)]);
  const manager = ORG_MANAGERS.includes(org.myRole);
  const canMakeLogins = manager && org.campus && org.status === 'VERIFIED';

  return (
    <>
      <Breadcrumbs label={t('campus.title')} items={[{ label: t('campus.title'), href: '/app/campus' }, { label: org.name, href: `/app/campus/org/${org.id}` }, { label: t('campus.peopleTitle') }]} />
      <PageHeader
        title={t('campus.peopleTitle')} description={t('campus.peopleBody')}
        actions={manager ? (
          <FormDialog
            trigger={t('campus.addMember')} title={t('campus.addMember')} description={t('campus.addMemberBody')} endpoint={`/orgs/${org.id}/members`}
            submitLabel={t('campus.addMember')} success={t('campus.addMemberDone')}
            fields={[
              { name: 'email', label: t('campus.org.email'), type: 'email', required: true },
              { name: 'role', label: t('campus.role'), type: 'select', required: true, defaultValue: 'TEACHER', options: ['TEACHER', 'MANAGER', 'ADMIN', 'MEMBER'].map((r) => ({ value: r, label: t(`campus.org.roles.${r}`) })) },
              { name: 'title', label: t('campus.memberTitle') },
              { name: 'department', label: t('campus.department') },
            ]}
          />
        ) : undefined}
      />

      {canMakeLogins && (
        <div className="mb-8">
          <Panel title={t('campus.studentsTitle')} description={t('campus.studentsBody')}>
            <StudentsImport orgId={org.id} orgName={org.name} loginUrl={`${SITE}/${locale}/login`} />
          </Panel>
        </div>
      )}

      <form className="mb-4 flex flex-wrap items-end gap-2" action="">
        <div className="min-w-56 flex-1">
          <label htmlFor="people-q" className={fieldClass.label}>{t('campus.search')}</label>
          <input id="people-q" name="q" defaultValue={q} placeholder={t('campus.searchHint')} className={fieldClass.input} />
        </div>
        <div>
          <label htmlFor="people-role" className={fieldClass.label}>{t('campus.role')}</label>
          <select id="people-role" name="role" defaultValue={role} className={cx(fieldClass.input, 'w-auto')}>
            {FILTERS.map((r) => <option key={r} value={r}>{r ? t(`campus.org.roles.${r}`) : t('campus.allRoles')}</option>)}
          </select>
        </div>
        <button type="submit" className="fx-btn fx-secondary fx-md"><Search size={15} />{t('campus.search')}</button>
      </form>

      {members.length === 0 ? <EmptyState title={t('campus.noPeople')} /> : (
        <DataTable
          caption={t('campus.peopleTitle')} rows={members} rowKey={(m) => m.userId}
          columns={[
            {
              header: t('campus.person'),
              cell: (m) => (
                <span>
                  <span className="font-medium">{m.name}</span>
                  <span className="block font-mono text-xs text-muted">@{m.username}</span>
                  {m.firstLoginPending && <Badge tone="warning" className="mt-1">{t('campus.firstLoginPending')}</Badge>}
                </span>
              ),
            },
            { header: t('campus.role'), cell: (m) => (manager ? <MemberRoleSelect orgId={org.id} userId={m.userId} role={m.role} label={t('campus.role')} /> : t(`campus.org.roles.${m.role}`)) },
            { header: t('campus.details'), cell: (m) => <span className="text-xs text-muted">{[m.title, m.department, m.group, m.studentNumber].filter(Boolean).join(' · ') || '—'}</span> },
            { header: t('campus.lastSeen'), cell: (m) => <span className="text-xs">{m.lastSeenAt ? d(m.lastSeenAt) : t('campus.never')}</span> },
            {
              header: '', align: 'end',
              cell: (m) => manager && m.role !== 'OWNER' && (
                <span className="flex justify-end gap-1">
                  {m.managed && <ResetPasswordButton orgId={org.id} userId={m.userId} name={m.name} />}
                  <RemoveMemberButton orgId={org.id} userId={m.userId} name={m.name} />
                </span>
              ),
            },
          ]}
        />
      )}
    </>
  );
}
