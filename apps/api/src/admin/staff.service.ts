/**
 * The tools for running the team and going live: staff invitations by email (the founder and
 * super admins), and the founder's launch reset that removes every account and everything made
 * with them before real people arrive, leaving only the team the founder names.
 */
import { SYSTEM_RULES } from '@faith/automation';
import { Injectable } from '@nestjs/common';
import { FOUNDER_ROLE, STAFF_ROLES } from '@faith/config';
import type { launchResetBody, staffInviteBody } from '@faith/validators';
import type { z } from 'zod';
import type { AuthContext } from '../auth/context';
import { BackupService } from '../core/backup.service';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { logger } from '../core/logger';
import { AuditService } from '../core/platform.services';
import { PrismaService } from '../core/prisma.service';
import { founderEmails } from '../identity/badges';
import { applyInvites } from '../identity/invites';

/** Roles only the founder may promise, or take back once promised. */
const FOUNDER_GRANTS = [FOUNDER_ROLE, 'super_admin'];

/**
 * Tables a launch reset keeps: the platform's own reference data and settings. Everything else
 * belongs to an account, or was made by one, and goes.
 */
export const RESET_KEEP = new Set([
  '_prisma_migrations', 'Role', 'Permission', 'RolePermission', 'SubscriptionPlan', 'FeatureEntitlement',
  'ProductCategory', 'PlatformSetting', 'FeatureFlag', 'Experiment', 'ExchangeRate', 'StaffInvite',
]);

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly backups: BackupService,
  ) {}

  private founder(a: AuthContext) {
    if (!a.roles.includes(FOUNDER_ROLE)) throw forbidden('FOUNDER_REQUIRED');
  }

  /** The founder and super admins run the team; only the founder deals in super admins. */
  private manager(a: AuthContext, roles: string[] = []) {
    if (!a.roles.includes(FOUNDER_ROLE) && !a.roles.includes('super_admin')) throw forbidden('SUPER_ADMIN_REQUIRED');
    if (roles.some((r) => FOUNDER_GRANTS.includes(r))) this.founder(a);
  }

  async invites(a: AuthContext) {
    this.manager(a);
    const rows = await this.prisma.db.staffInvite.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    const users = await this.prisma.db.user.findMany({
      where: { email: { in: rows.map((r) => r.email) } },
      select: { email: true, profile: { select: { displayName: true } }, roles: { select: { role: { select: { key: true } } } } },
    });
    return rows.map((r) => {
      const u = users.find((x) => x.email.toLowerCase() === r.email);
      return { ...r, account: u ? { name: u.profile?.displayName ?? null, roles: u.roles.map((x) => x.role.key) } : null };
    });
  }

  /**
   * Promises roles to an address. If its owner already has a proven account (a Google sign-in),
   * the roles are given at once; otherwise on their first proven sign-in.
   */
  async invite(a: AuthContext, body: z.infer<typeof staffInviteBody>) {
    this.manager(a, body.roles);
    const email = body.email.toLowerCase();
    // An invitation already promising founder rights is the founder's to change.
    const prior = await this.prisma.db.staffInvite.findUnique({ where: { email }, select: { roles: true } });
    if (prior) this.manager(a, prior.roles);
    const invite = await this.prisma.db.staffInvite.upsert({
      where: { email },
      update: { roles: body.roles, note: body.note ?? null, createdById: a.user.id, claimedAt: null, claimedById: null },
      create: { email, roles: body.roles, note: body.note ?? null, createdById: a.user.id },
    });
    await this.audit.record({ actor: a.user, action: 'staff.invited', resourceType: 'StaffInvite', resourceId: invite.id, metadata: { email, roles: body.roles } });
    const existing = await this.prisma.db.user.findUnique({ where: { email }, select: { id: true, _count: { select: { accounts: true } } } });
    const granted = existing && existing._count.accounts > 0 ? await applyInvites(this.prisma.db, existing.id) : [];
    return { ...invite, granted };
  }

  async removeInvite(a: AuthContext, id: string) {
    this.manager(a);
    const invite = await this.prisma.db.staffInvite.findUnique({ where: { id } });
    if (!invite) throw notFound();
    this.manager(a, invite.roles);
    await this.prisma.db.staffInvite.delete({ where: { id } });
    await this.audit.record({ actor: a.user, action: 'staff.invite_removed', resourceType: 'StaffInvite', resourceId: id, metadata: { email: invite.email } });
    return { removed: true };
  }

  /** What a launch reset would remove, counted, and who holds staff roles now, for the founder to see first. */
  async resetPreview(a: AuthContext) {
    this.founder(a);
    const db = this.prisma.db;
    const [users, orders, products, courses, communities, organizations, staff] = await Promise.all([
      db.user.count(), db.order.count(), db.product.count(), db.course.count(), db.community.count(), db.organization.count(),
      db.userRole.findMany({
        where: { role: { key: { in: [...STAFF_ROLES] } }, user: { status: 'ACTIVE' } },
        select: { role: { select: { key: true } }, user: { select: { email: true } } },
      }),
    ]);
    const current = new Map<string, Set<string>>();
    for (const s of staff) {
      if (s.user.email.endsWith('@faith.dev')) continue;
      const set = current.get(s.user.email) ?? new Set<string>();
      set.add(s.role.key);
      current.set(s.user.email, set);
    }
    return {
      counts: { users, orders, products, courses, communities, organizations },
      staff: [...current.entries()].map(([email, roles]) => ({ email, roles: [...roles] })),
      founderEmail: a.user.email.toLowerCase(),
    };
  }

  /**
   * Removes every account and everything made with them, the founder's own included, so the
   * platform opens empty. Before anything goes, an encrypted backup of the whole database is
   * written to storage (no backup, no reset). Then the only staff left are the team the founder
   * names: the founder and the super admins, promised to their email addresses and given when
   * each signs in with that address proven (Google). Every other invitation and role goes.
   * Reference data (roles, plans, categories, settings, exchange rates) stays.
   */
  async reset(a: AuthContext, body: z.infer<typeof launchResetBody>, ip?: string) {
    this.founder(a);
    // A typo here would leave FAITH without a founder: the address must be the founder's own, or
    // one the server already trusts as a founder (FOUNDER_EMAILS).
    const founderEmail = body.founderEmail.toLowerCase();
    if (founderEmail !== a.user.email.toLowerCase() && !founderEmails().includes(founderEmail)) throw badRequest('FOUNDER_EMAIL_UNKNOWN');
    // No note: notes are shown as written, and the role badges already say who each person is.
    const team = [
      { email: founderEmail, roles: [FOUNDER_ROLE, 'super_admin'] },
      ...body.superAdmins.map((email) => ({ email: email.toLowerCase(), roles: ['super_admin'] })),
    ];

    const backup = await this.backups.run();
    if (!backup) throw conflict('BACKUP_RUNNING');

    const db = this.prisma.db;
    const preview = await this.resetPreview(a);
    const tables = await db.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = current_schema()`;
    const wipe = tables.map((t) => t.tablename).filter((t) => !RESET_KEEP.has(t));
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '30s'`);
      // TRUNCATE skips row triggers, so the ledger's immutability guard does not stop it; that guard
      // is about changing history, and here the whole history is being archived and started over.
      await tx.$executeRawUnsafe(`TRUNCATE TABLE ${wipe.map(quote).join(', ')} RESTART IDENTITY CASCADE`);
      await tx.platformSetting.deleteMany({ where: { key: 'platform.demoData' } });
      await tx.featureFlag.updateMany({ data: { allowUsers: [] } });
      // The team starts over too: only the people named here are promised a staff role.
      await tx.staffInvite.deleteMany({});
      await tx.staffInvite.createMany({ data: team });
      await tx.auditLog.create({
        data: {
          actorId: null, action: 'platform.launch_reset', resourceType: 'platform', ipAddress: ip,
          metadata: { by: a.user.email, backup: backup.name, removed: preview.counts, team: team.map((m) => ({ email: m.email, roles: m.roles })) },
        },
      });
    }, { timeout: 120_000, maxWait: 20_000 });
    // The platform's own notification rules go with the wipe; they are put back at once, so
    // sales, purchases and refunds keep telling people without waiting for a restart.
    for (const rule of SYSTEM_RULES) {
      await db.automationRule.upsert({
        where: { key: rule.key },
        update: { name: rule.name, trigger: rule.trigger, actions: rule.actions },
        create: { key: rule.key, name: rule.name, trigger: rule.trigger, actions: rule.actions },
      });
    }
    logger.warn({ backup: backup.name, tables: wipe.length, team: team.length }, 'launch reset: every account removed');
    return { backup: backup.name, removed: preview.counts, team: team.map((m) => ({ email: m.email, roles: m.roles })) };
  }
}
