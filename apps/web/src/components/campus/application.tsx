'use client';

import { cx, fieldClass } from '@/components/ui/primitives';
import { ORG_APPLICATION, type OrgField, type OrgTypeKey } from '@faith/config';
import { useTranslations } from 'next-intl';
import { useId } from 'react';

export const applicationOf = (type: string) => ORG_APPLICATION[type as OrgTypeKey];

/** One question of the application, in the shape its answer needs. */
function Question({ field, value }: { field: OrgField; value?: string | null }) {
  const t = useTranslations();
  const id = useId();
  const label = t(`campus.apply.fields.${field.key}`);
  const common = { id, name: field.column ? field.key : `q_${field.key}`, required: field.required, defaultValue: value ?? '', className: fieldClass.input };
  return (
    <div className={cx('animate-rise', field.type === 'textarea' && 'sm:col-span-2')}>
      <label htmlFor={id} className={fieldClass.label}>{label}{field.required && <span className="text-accent"> *</span>}</label>
      {field.type === 'textarea' ? <textarea {...common} rows={3} maxLength={1000} />
        : field.type === 'select' ? (
          <select {...common}>
            <option value="">{t('campus.apply.pick')}</option>
            {field.options?.map((o) => <option key={o} value={o}>{t(`campus.apply.options.${o}`)}</option>)}
          </select>
        )
        : <input {...common} type={field.type === 'url' ? 'url' : 'text'} inputMode={field.type === 'number' || field.key === 'tin' ? 'numeric' : undefined} pattern={field.type === 'number' ? '[0-9]{1,9}' : undefined} maxLength={field.type === 'number' ? 9 : 300} placeholder={field.type === 'url' ? 'https://' : undefined} />}
    </div>
  );
}

/** The questions FAITH asks this kind of organization, with the answers already given. */
export function ApplicationQuestions({ type, values }: { type: string; values: Record<string, string | null | undefined> }) {
  return <>{applicationOf(type)?.fields.map((f) => <Question key={`${type}-${f.key}`} field={f} value={values[f.key]} />)}</>;
}

/** The answers in a submitted form: the organization's own columns, and the rest. */
export function readApplication(type: string, form: FormData) {
  const columns: Record<string, string> = {};
  const details: Record<string, string> = {};
  for (const f of applicationOf(type)?.fields ?? []) {
    const v = String(form.get(f.column ? f.key : `q_${f.key}`) ?? '').trim();
    if (f.column) columns[f.key] = v;
    else if (v) details[f.key] = v;
  }
  return { columns, details };
}

/** What to have ready for this kind of application, shown as soon as the kind is picked. */
export function DocumentsNeeded({ type }: { type: string }) {
  const t = useTranslations();
  return (
    <ul className="space-y-1.5 text-sm">
      {applicationOf(type)?.documents.map((d) => (
        <li key={d.group} className="flex items-start gap-2">
          <span aria-hidden className={cx('mt-1.5 size-1.5 shrink-0 rounded-full', d.required ? 'bg-neon' : 'bg-subtle')} />
          <span>{d.kinds.map((k) => t(`campus.verify.kinds.${k}`)).join(' / ')} <span className="text-xs text-subtle">· {d.required ? t('campus.verify.required') : t('campus.verify.optional')}</span></span>
        </li>
      ))}
    </ul>
  );
}
