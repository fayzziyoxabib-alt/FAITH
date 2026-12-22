import type { OrgRole } from '@faith/database';

/**
 * Who runs an organization's business (its store, payment card, jobs and campaigns): an allow
 * list, so roles added later (teachers, students) never get it by not being MEMBER.
 */
export const ORG_MANAGERS: OrgRole[] = ['OWNER', 'ADMIN', 'MANAGER'];
