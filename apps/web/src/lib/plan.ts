import type { Me } from './types';

const CAMPUS = ['university', 'educator', 'student'];

/**
 * Who does more than look and buy: Pro while it lasts, a campus's people (the campus pays its own
 * fee) and staff. The API applies the same rule; this only decides what a page offers.
 */
export const mayWork = (me: Me) =>
  me.pro || me.permissions.includes('course.manage') || me.permissions.includes('admin.access') || me.roles.some((r) => CAMPUS.includes(r));
