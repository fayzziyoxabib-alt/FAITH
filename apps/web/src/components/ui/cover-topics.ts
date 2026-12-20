/** Which drawing stands for a thing that has no artwork of its own. The drawings are in cover-motifs.tsx. */
export type Motif = 'code' | 'market' | 'route' | 'slides' | 'chat' | 'card' | 'shop' | 'player' | 'growth' | 'circle' | 'pages' | 'type' | 'icons' | 'globe' | 'dashboard' | 'crescent' | 'shield' | 'phone' | 'brief' | 'box';

/** Words in a title that say what it is about, most specific first. Uzbek and Russian included. */
const WORDS: [RegExp, Motif][] = [
  [/ramadan|ramazon|рамадан|hayit|eid\b/i, 'crescent'],
  [/icon|ikon|иконк/i, 'icons'],
  [/logisti|deliver|yetkaz|delivery|fleet|логист|достав/i, 'route'],
  [/pitch|deck|slide|investor|prezent|taqdim|презент/i, 'slides'],
  [/support|chat|\bbot\b|telegram|messag|yordam|чат|бот/i, 'chat'],
  [/fintech|payment|wallet|bank|billing|toʻlov|to'lov|moliya|финтех|платеж|оплат/i, 'card'],
  [/locale|language|translat|\btil\b|tarjima|язык|перевод/i, 'globe'],
  [/marketplace|multi-vendor|marketpleys|маркетплейс/i, 'market'],
  [/scal(e|ing)|growth|revenue|oʻsish|o'sish|savdo|sotuv|рост|продаж/i, 'growth'],
  [/circle|club|communit|membership|jamiyat|klub|клуб|сообществ/i, 'circle'],
  [/retail|store|shop|doʻkon|do'kon|магазин/i, 'shop'],
  [/brand|brend|typograph|font|logo|бренд|шрифт|логотип/i, 'type'],
  [/mobile|\bapp\b|\bux\b|ilova|приложен/i, 'phone'],
  [/playbook|script|template|checklist|guide|book|shablon|kitob|шаблон|книг/i, 'pages'],
  [/story|video|reel|film|montaj|видео|монтаж/i, 'player'],
];

const TYPES: Record<string, Motif> = {
  SOURCE_CODE: 'code', WEBSITE_TEMPLATE: 'market', SAAS_ACCESS: 'dashboard', DESIGN_TEMPLATE: 'type', DIGITAL_DOWNLOAD: 'box',
  COURSE: 'player', MEMBERSHIP: 'circle', DIGITAL_LICENSE: 'shield', SERVICE: 'brief',
};

/** The drawing for a thing: by its title where the title is telling, otherwise by its type. */
export function motifFor(title: string | undefined, kind: string | undefined): Motif {
  const word = title ? WORDS.find(([re]) => re.test(title))?.[1] : undefined;
  return word ?? (kind ? TYPES[kind] : undefined) ?? 'box';
}
