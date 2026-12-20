import { Activity, Boxes, Calculator, ChartLine, Code, CreditCard, Megaphone, MessagesSquare, Radar, Sparkles, TicketPercent, Users, type LucideIcon } from 'lucide-react';
import { cx } from './primitives';

/** What an app does, read from its name first and its category otherwise. */
const WORDS: [RegExp, LucideIcon][] = [
  [/copilot|assistant|yordamchi|\bai\b/i, Sparkles], [/radar|alert|monitor/i, Radar], [/pulse|live|analytic|tahlil/i, Activity],
  [/soliq|tax|hisob|account|налог/i, Calculator], [/kupon|coupon|discount|chegirma|promo/i, TicketPercent], [/mijoz|crm|customer|client|клиент/i, Users],
];
const CATEGORIES: Record<string, LucideIcon> = { analytics: ChartLine, marketing: Megaphone, operations: Boxes, finance: CreditCard, communication: MessagesSquare, developer: Code };

/** The icon of an app that has not supplied its own. */
export function AppIcon({ name, category, size = 'md' }: { name: string; category: string; size?: 'md' | 'lg' }) {
  const Icon = WORDS.find(([re]) => re.test(name))?.[1] ?? CATEGORIES[category] ?? Boxes;
  return (
    <span aria-hidden className={cx('stat-icon shrink-0', size === 'lg' ? 'size-16! rounded-2xl!' : 'size-11!')}>
      <Icon size={size === 'lg' ? 30 : 21} strokeWidth={1.7} />
    </span>
  );
}
