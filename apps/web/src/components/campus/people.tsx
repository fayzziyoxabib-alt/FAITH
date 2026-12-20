'use client';

import { Modal, toast, useErrorMessage } from '@/components/ui/client';
import { Button, fieldClass } from '@/components/ui/primitives';
import { useRouter } from '@/i18n/navigation';
import { clientApi } from '@/lib/client';
import { parseStudents } from '@/lib/students';
import { Copy, Download, FileUp, KeyRound, Loader2, Printer } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useId, useMemo, useState } from 'react';

type Credential = { name: string; username: string; password: string | null; status: 'created' | 'existing' };

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * Student logins in bulk. The passwords appear here once: the page offers them to copy, download
 * or print, and FAITH keeps only their hashes. Each student changes it at first sign-in.
 */
export function StudentsImport({ orgId, orgName, loginUrl }: { orgId: string; orgName: string; loginUrl: string }) {
  const t = useTranslations();
  const id = useId();
  const router = useRouter();
  const errorMessage = useErrorMessage();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<Credential[] | null>(null);
  const rows = useMemo(() => parseStudents(text), [text]);

  async function create() {
    if (!rows.length) return;
    setBusy(true);
    const out: Credential[] = [];
    try {
      for (let i = 0; i < rows.length; i += 300) {
        const r = await clientApi<{ students: Credential[] }>(`/orgs/${orgId}/students`, { body: { students: rows.slice(i, i + 300) } });
        out.push(...r.students);
      }
      setMade(out);
      setText('');
      router.refresh();
    } catch (err) {
      if (out.length) setMade(out);
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const sheet = (made ?? []).filter((c) => c.password);
  const csv = () => ['name,username,password', ...sheet.map((c) => [c.name, c.username, c.password ?? ''].map(csvCell).join(','))].join('\r\n');

  function download() {
    const blob = new Blob([`\uFEFF${csv()}`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${orgName.replace(/[^\w-]+/g, '_')}-logins.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  function print() {
    const w = window.open('', '_blank', 'width=800,height=900');
    if (!w) return;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    w.document.write(`<!doctype html><meta charset="utf-8"><title>${esc(orgName)}</title><style>body{font-family:system-ui,sans-serif;padding:24px}div{border:1px dashed #999;padding:12px 16px;margin:0 0 12px;break-inside:avoid}b{font-size:15px}code{font-size:15px}</style>`
      + sheet.map((c) => `<div><b>${esc(c.name)}</b><br>${esc(t('campus.people.printSite'))}: ${esc(loginUrl)}<br>${esc(t('campus.people.username'))}: <code>${esc(c.username)}</code><br>${esc(t('campus.people.password'))}: <code>${esc(c.password ?? '')}</code><br><small>${esc(t('campus.people.printNote'))}</small></div>`).join(''));
    w.document.close();
    w.focus();
    w.print();
  }

  if (made) {
    return (
      <div className="space-y-3" data-testid="student-logins">
        <p className="text-sm font-medium">{t('campus.people.madeTitle', { count: sheet.length })}</p>
        <p className="text-sm text-warning">{t('campus.people.madeOnce')}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => navigator.clipboard?.writeText(csv()).then(() => toast.success(t('campus.people.copied')), () => {})}><Copy size={14} />{t('campus.people.copy')}</Button>
          <Button size="sm" variant="secondary" onClick={download}><Download size={14} />{t('campus.people.download')}</Button>
          <Button size="sm" variant="secondary" onClick={print}><Printer size={14} />{t('campus.people.print')}</Button>
        </div>
        <div className="max-h-80 overflow-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-line text-start text-xs text-subtle"><th className="p-2 text-start">{t('campus.people.name')}</th><th className="p-2 text-start">{t('campus.people.username')}</th><th className="p-2 text-start">{t('campus.people.password')}</th></tr></thead>
            <tbody>
              {made.map((c) => (
                <tr key={c.username + c.name} className="border-b border-line last:border-0">
                  <td className="p-2">{c.name}</td>
                  <td className="p-2 font-mono">{c.username}</td>
                  <td className="p-2 font-mono">{c.password ?? <span className="font-sans text-xs text-muted">{t('campus.people.existing')}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button size="sm" onClick={() => setMade(null)}>{t('campus.people.doneSaved')}</Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <label htmlFor={id} className={fieldClass.label}>{t('campus.people.pasteLabel')}</label>
      <textarea
        id={id} rows={8} value={text} onChange={(e) => setText(e.target.value)} className={`${fieldClass.input} font-mono text-[0.8125rem]`}
        placeholder={'Dilnoza Rahimova; S-2026-001; CS-21; Computer Science\nJasur Aliyev; S-2026-002; CS-21; ; jasur@mail.uz'} data-testid="students-paste"
      />
      <p className="text-xs text-muted">{t('campus.people.pasteHint')}</p>
      <label htmlFor={`${id}-csv`} className="fx-btn fx-secondary fx-sm cursor-pointer"><FileUp size={14} />{t('campus.people.fromMoodle')}</label>
      <input
        id={`${id}-csv`} type="file" accept=".csv,.txt,text/csv" className="sr-only" data-testid="students-csv"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then(setText); }}
      />
      <Button onClick={create} disabled={!rows.length || busy} data-testid="students-create">
        {busy && <Loader2 size={15} className="animate-spin" />}{t('campus.people.create', { count: rows.length })}
      </Button>
    </div>
  );
}

/** A new password for a login the organization made. Shown once. */
export function ResetPasswordButton({ orgId, userId, name }: { orgId: string; userId: string; name: string }) {
  const t = useTranslations();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState(false);
  const [shown, setShown] = useState<{ username: string; password: string } | null>(null);

  async function run() {
    if (!window.confirm(t('campus.people.resetConfirm', { name }))) return;
    setBusy(true);
    try {
      setShown(await clientApi<{ username: string; password: string }>(`/orgs/${orgId}/members/${userId}/reset-password`, { body: {} }));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="ghost" onClick={run} disabled={busy} aria-label={t('campus.people.reset')}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}<span className="hidden sm:inline">{t('campus.people.reset')}</span>
      </Button>
      <Modal open={!!shown} onOpenChange={(v) => !v && setShown(null)} title={t('campus.people.resetTitle', { name })} description={t('campus.people.madeOnce')}>
        {shown && (
          <dl className="space-y-2 text-sm">
            <div><dt className="text-xs text-subtle">{t('campus.people.username')}</dt><dd className="font-mono text-base">{shown.username}</dd></div>
            <div><dt className="text-xs text-subtle">{t('campus.people.password')}</dt><dd className="font-mono text-base">{shown.password}</dd></div>
          </dl>
        )}
      </Modal>
    </>
  );
}
