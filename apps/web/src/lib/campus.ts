/** Shapes of the campus API: organizations, their posts, videos and members. */

export type OrgBrandRow = {
  id: string; slug: string; name: string; type: string; status: string; verifiedAt: string | null; legalName: string | null;
  tagline: string | null; about: string | null; logoKey: string | null; coverKey: string | null; email: string | null; phone: string | null;
  website: string | null; country: string | null; city: string | null; address: string | null; foundedYear: number | null;
  socials: Record<string, string | null> | null; domain: string | null; domainVerifiedAt: string | null;
};

export type MyOrg = OrgBrandRow & { joinCode: string | null; memberRole: string; _count: { members: number } };

export type PostCard = {
  id: string; slug: string; kind: 'NEWS' | 'EVENT' | 'COMPETITION'; title: string; coverKey: string | null; startsAt: string | null; endsAt: string | null;
  location: string | null; onlineUrl: string | null; acceptEntries: boolean; applyBy: string | null; capacity: number | null; prize: string | null;
  membersOnly: boolean; resultsAt: string | null; createdAt: string; status: string;
  org: { slug: string; name: string; logoKey: string | null; verifiedAt: string | null };
  _count: { entries: number };
};

export type VideoCard = { id: string; title: string; thumbKey: string | null; durationSec: number | null; views: number; createdAt: string; product?: VideoProduct | null };
/** What a paid video costs and the plan it is bought as. */
export type VideoProduct = { slug: string; status: string; priceFromMinor: string; currency: string; variants: { id: string }[] };

/** Roles that run the organization (brand, people, codes). */
export const ORG_MANAGERS = ['OWNER', 'ADMIN'];
/** Roles that may also teach and write news, events and competitions. */
export const ORG_EDITORS = ['OWNER', 'ADMIN', 'MANAGER', 'TEACHER'];

export const duration = (sec: number | null) => {
  if (!sec) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
