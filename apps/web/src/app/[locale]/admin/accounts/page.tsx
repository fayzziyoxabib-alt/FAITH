import { IssueAccount, ResetIssued } from '@/components/admin/accounts';
import { IntlScope } from '@/components/auth/scope';
import { FormDialog } from '@/components/ui/client';
import { Badge, Card, DataTable, EmptyState, PageHeader, StatusBadge } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { pageContext } from '@/lib/page';
import { notFound } from 'next/navigation';

type Account = {
  id: string; status: string; createdAt: string; waiting: boolean; name: string; username: string; roles: string[]; orgs: { id: string; name: string; role: string }[]; lastSeenAt: string | null;
};
type Queue = { items: { id: string; name: string; status: string }[] };

const ROLES = ['support', 'dispatcher', 'super_support', 'moderator', 'finance', 'admin', 'super_admin'];

/** The founder's own page: logins and passwords for support, the call centre, staff and campuses. */
export default async function AdminAccounts() {
  const { t, d, me, status } = await pageContext();
  if (!me.permissions.includes('admin.accounts.issue')) notFound();
  const [accounts, queue] = await Promise.all([api<Account[]>('/admin/accounts'), api<Queue>('/admin/campuses')]);
  const orgs = queue.items.filter((o) => o.status === 'VERIFIED').map((o) => ({ id: o.id, name: o.name }));
  return (
    <IntlScope ns={['admin', 'campus', 'app']}>
      <PageHeader
        title={t('admin.nav.accounts')} description={t('admin.accounts.body')}
        actions={<IssueAccount roles={ROLES.map((r) => ({ value: r, label: t(`app.roles.${r}`) }))} orgs={orgs} />}
      />
      <Card className="mb-8 space-y-1 p-5 text-sm text-muted">
        {['support', 'dispatcher', 'super_support'].map((r) => <p key={r}><span className="font-medium text-ink">{t(`app.roles.${r}`)}</span> — {t(`admin.staff.roleHints.${r}`)}</p>)}
      </Card>
      {accounts.length === 0 ? <EmptyState title={t('admin.accounts.empty')} /> : (
        <DataTable
          caption={t('admin.nav.accounts')} rows={accounts} rowKey={(a) => a.id}
          columns={[
            { header: t('admin.accounts.name'), cell: (a) => <span><span className="font-medium">{a.name}</span><span className="block font-mono text-xs text-muted">{a.username}</span></span> },
            {
              header: t('admin.accounts.does'),
              cell: (a) => <span className="flex flex-wrap gap-1">{a.roles.map((r) => <Badge key={r} tone="accent">{t(`app.roles.${r}`)}</Badge>)}{a.orgs.map((o) => <Badge key={o.id}>{o.name} · {t(`campus.org.roles.${o.role}`)}</Badge>)}</span>,
            },
            {
              header: t('app.orders.status'),
              cell: (a) => <span className="flex flex-col gap-1 text-xs"><StatusBadge status={a.status} label={status(a.status)} /><span className="text-muted">{a.lastSeenAt ? t('admin.accounts.seen', { date: d(a.lastSeenAt) }) : t('admin.accounts.never')}</span></span>,
            },
            {
              header: '', align: 'end',
              cell: (a) => (
                <span className="flex justify-end gap-1">
                  <ResetIssued userId={a.id} name={a.name} />
                  <FormDialog
                    trigger={a.status === 'SUSPENDED' ? t('admin.reinstate') : t('admin.suspend')} title={a.status === 'SUSPENDED' ? t('admin.reinstate') : t('admin.suspend')} description={t('admin.suspendBody')} triggerVariant="secondary"
                    endpoint={`/admin/users/${a.id}/status`} extra={{ status: a.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED', confirm: true }} submitLabel={t('common.confirm')} success={t('common.saved')}
                    fields={[{ name: 'reason', label: t('app.orders.refundReason'), type: 'textarea', required: true, minLength: 3 }]}
                  />
                </span>
              ),
            },
          ]}
        />
      )}
    </IntlScope>
  );
}
