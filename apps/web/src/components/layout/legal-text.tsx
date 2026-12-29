import { CONTACT_EMAIL, DELETE_ACCOUNT_URL } from '@/content/legal';
import { Link } from '@/i18n/navigation';

const LINKS = new RegExp(`(${[CONTACT_EMAIL, DELETE_ACCOUNT_URL].map((s) => s.replace(/[.+]/g, '\\$&')).join('|')})`);
const link = 'text-ink underline underline-offset-2 [overflow-wrap:anywhere] hover:text-neon';

/** A line of a legal text, with FAITH's email and the account deletion page in it made into links. */
export function LegalText({ children }: { children: string }) {
  return children.split(LINKS).map((part, i) =>
    part === CONTACT_EMAIL ? <a key={i} href={`mailto:${CONTACT_EMAIL}`} className={link}>{part}</a>
      : part === DELETE_ACCOUNT_URL ? <Link key={i} href="/delete-account" className={link}>{part}</Link>
      : part);
}
