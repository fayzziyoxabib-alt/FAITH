import { ActionButton, FormDialog } from '@/components/ui/client';
import { Badge, EmptyState, PageHeader, cx } from '@/components/ui/primitives';
import { Link } from '@/i18n/navigation';
import { api } from '@/lib/api';
import { fileSize } from '@/lib/format';
import { pageContext } from '@/lib/page';
import { CheckCircle2, CircleAlert, CircleMinus, CircleX, FileText } from 'lucide-react';

type Check = { key: string; result: 'pass' | 'warn' | 'fail' | 'skip'; detail?: string };
type Row = {
  id: string; kind: string; status: string; createdAt: string; decidedAt: string | null; decisionNote: string | null;
  evidence: { note?: string | null; details?: Record<string, string | null> } | null; checks: Check[];
  user: { id: string; email: string; createdAt: string; profile: { displayName: string; username: string } | null };
  org: { id: string; name: string; slug: string; type: string; legalName: string | null; tin: string | null; licenseNumber: string | null; domain: string | null; domainVerifiedAt: string | null; website: string | null; city: string | null } | null;
  documents: { id: string; kind: string; fileName: string; fileMime: string; sizeBytes: number }[];
};

const TABS = ['PENDING', 'APPROVED', 'REJECTED'] as const;
const ICON = { pass: CheckCircle2, warn: CircleAlert, fail: CircleX, skip: CircleMinus };
const TONE = { pass: 'text-positive', warn: 'text-warning', fail: 'text-negative', skip: 'text-subtle' };

/**
 * Identity and organization documents waiting for a person to look at them. The automatic checks
 * come first (red needs a reason to approve anyway); every document opened is on the audit log.
 */
export default async function AdminVerifications({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const sp = await searchParams;
  const tab = TABS.includes(sp.status as (typeof TABS)[number]) ? (sp.status as (typeof TABS)[number]) : 'PENDING';
  const { t, d } = await pageContext();
  const rows = await api<Row[]>(`/admin/verifications?status=${tab}`);
  const label = (k: string) => (t.has(`campus.apply.fields.${k}`) ? t(`campus.apply.fields.${k}`) : t.has(`campus.verify.${k}`) ? t(`campus.verify.${k}`) : k);
  const answer = (v: string | null) => (v && t.has(`campus.apply.options.${v}`) ? t(`campus.apply.options.${v}`) : v);
  return (
    <>
      <PageHeader title={t('admin.nav.verifications')} description={t('admin.verify.body')} />
      <nav aria-label={t('admin.nav.verifications')} className="mb-6 flex gap-1.5">
        {TABS.map((s) => (
          <Link key={s} href={`/admin/verifications?status=${s}`} className={cx('rounded-full border px-3 py-1 text-sm', tab === s ? 'border-accent bg-accent-soft text-ink' : 'border-line text-muted hover:text-ink')}>
            {t(`campus.verify.statuses.${s}`)}
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? <EmptyState title={t('admin.queueEmpty')} /> : (
        <ul className="space-y-4">
          {rows.map((r) => {
            const fails = r.checks.filter((c) => c.result === 'fail').length;
            return (
              <li key={r.id} className="card space-y-4 p-5" data-testid="verification">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">
                      {t(`campus.verify.requestKinds.${r.kind}`)}{r.org ? ` · ${r.org.name}` : ''}
                      {fails > 0 && <Badge tone="negative">{t('admin.verify.fails', { n: fails })}</Badge>}
                    </p>
                    <p className="mt-0.5 text-sm text-muted">
                      {r.user.profile?.displayName} · <span className="font-mono">{r.user.email}</span> · {t('admin.verify.accountSince', { date: d(r.user.createdAt) })} · {d(r.createdAt)}
                    </p>
                  </div>
                  {r.status === 'PENDING' ? (
                    <div className="flex flex-wrap gap-2">
                      <ActionButton
                        endpoint={`/admin/verifications/${r.id}/decide`} body={{ approve: true }} variant="primary" label={t('admin.verify.approve')}
                        confirm={{ title: t('admin.verify.approve'), body: fails ? t('admin.verify.approveWithFails', { n: fails }) : t('admin.verify.approveBody') }}
                      />
                      <FormDialog
                        trigger={t('admin.verify.reject')} title={t('admin.verify.reject')} description={t('admin.verify.rejectBody')} triggerVariant="secondary"
                        endpoint={`/admin/verifications/${r.id}/decide`} extra={{ approve: false }} submitLabel={t('admin.verify.reject')}
                        fields={[{ name: 'note', label: t('admin.verify.reason'), type: 'textarea', required: true, rows: 3 }]}
                      />
                    </div>
                  ) : (
                    <span className="text-sm text-muted">{d(r.decidedAt)}{r.decisionNote ? ` · ${r.decisionNote}` : ''}</span>
                  )}
                </div>

                {r.org && (
                  <dl className="grid gap-x-6 gap-y-1 rounded-xl border border-line p-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    <div><dt className="text-xs text-muted">{t('campus.org.type')}</dt><dd>{t(`campus.org.types.${r.org.type}`)}</dd></div>
                    <div><dt className="text-xs text-muted">{t('campus.org.legalName')}</dt><dd>{r.org.legalName ?? '—'}</dd></div>
                    <div><dt className="text-xs text-muted">{t('campus.org.tin')}</dt><dd className="font-mono">{r.org.tin ?? '—'}</dd></div>
                    <div><dt className="text-xs text-muted">{t('campus.org.licenseNumber')}</dt><dd>{r.org.licenseNumber ?? '—'}</dd></div>
                    <div><dt className="text-xs text-muted">{t('campus.org.domain')}</dt><dd>{r.org.domain ? `${r.org.domain} ${r.org.domainVerifiedAt ? '✓' : '✗'}` : '—'}</dd></div>
                    <div><dt className="text-xs text-muted">{t('campus.org.website')}</dt><dd className="break-all">{r.org.website ?? '—'}</dd></div>
                  </dl>
                )}

                {r.evidence?.details && Object.keys(r.evidence.details).length > 0 && (
                  <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
                    {Object.entries(r.evidence.details).filter(([, v]) => v).map(([k, v]) => (
                      <div key={k}><dt className="text-xs text-muted">{label(k)}</dt><dd className="break-words">{answer(v)}</dd></div>
                    ))}
                  </dl>
                )}
                {r.evidence?.note && <p className="text-sm text-muted">{t('admin.verify.applicantNote', { note: r.evidence.note })}</p>}

                <ul className="grid gap-1.5 sm:grid-cols-2">
                  {r.checks.map((c, i) => {
                    const Icon = ICON[c.result] ?? CircleMinus;
                    return (
                      <li key={`${c.key}-${i}`} className="flex items-start gap-2 text-sm">
                        <Icon size={16} className={cx('mt-0.5 shrink-0', TONE[c.result])} />
                        <span>
                          {t.has(`admin.verify.checks.${c.key}`) ? t(`admin.verify.checks.${c.key}`) : c.key}
                          {c.detail && <span className="block text-xs break-words text-muted">{c.detail}</span>}
                        </span>
                      </li>
                    );
                  })}
                </ul>

                <p className="flex flex-wrap gap-2">
                  {r.documents.map((doc) => (
                    <a key={doc.id} href={`/api/v1/verifications/documents/${doc.id}/file`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs hover:border-accent">
                      <FileText size={13} />{t(`campus.verify.kinds.${doc.kind}`)} · {fileSize(doc.sizeBytes)}
                    </a>
                  ))}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
