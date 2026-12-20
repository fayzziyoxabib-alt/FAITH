import { VerificationHistory, type MyVerification } from '@/components/campus/requests';
import { VerificationForm } from '@/components/campus/verification-form';
import { Breadcrumbs, Card, PageHeader, SectionTitle } from '@/components/ui/primitives';
import { api } from '@/lib/api';
import { pageContext } from '@/lib/page';
import { ShieldCheck } from 'lucide-react';

type Org = { id: string; name: string; type: string; details: Record<string, string> | null; status: string; legalName: string | null; tin: string | null; licenseNumber: string | null; myRole: string };

/** The organization proves itself: its registration, licence or accreditation, checked by FAITH. */
export default async function VerifyOrganization({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t, me } = await pageContext();
  const [org, mine] = await Promise.all([api<Org>(`/orgs/${id}/manage`), api<MyVerification[]>('/verifications')]);
  const history = mine.filter((r) => r.org?.id === org.id);
  const open = org.status !== 'VERIFIED' && org.status !== 'PENDING';
  return (
    <>
      <Breadcrumbs label={t('campus.title')} items={[{ label: t('campus.title'), href: '/app/campus' }, { label: org.name, href: `/app/campus/org/${org.id}` }, { label: t('campus.verifyTitle') }]} />
      <PageHeader title={t('campus.verifyTitle')} description={t('campus.verifyBody', { name: org.name })} />
      {org.status === 'VERIFIED' && <p className="mb-6 flex items-center gap-2 rounded-2xl border border-positive/40 p-4 text-sm"><ShieldCheck size={18} className="text-positive" />{t('campus.alreadyVerified')}</p>}
      {org.status === 'PENDING' && <p className="mb-6 rounded-2xl border border-warning/40 p-4 text-sm">{t('campus.pendingNote')}</p>}
      {open && (
        <Card className="mb-8 p-5 sm:p-6">
          <VerificationForm
            mode="ORGANIZATION" orgId={org.id} orgType={org.type}
            defaults={{ ...org.details, legalName: org.legalName, tin: org.tin, licenseNumber: org.licenseNumber, signerName: me.profile?.displayName ?? '' }}
          />
        </Card>
      )}
      {history.length > 0 && (
        <section>
          <SectionTitle title={t('campus.verify.history')} />
          <VerificationHistory rows={history} />
        </section>
      )}
    </>
  );
}
