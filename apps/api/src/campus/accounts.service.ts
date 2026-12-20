/**
 * Logins the founder makes for other people: support and call centre staff, moderators, and the
 * people who run a campus. Each signs in with a username and password, no email needed. The
 * password is shown once and kept only as a hash.
 */
import { Injectable } from '@nestjs/common';
import { CAMPUS_ORG_TYPES, STAFF_ROLES } from '@faith/config';
import type { accountIssueBody } from '@faith/validators';
import { hash } from '@node-rs/argon2';
import { randomBytes } from 'node:crypto';
import type { z } from 'zod';
import { slugify, uniqueSlug } from '../core/crypto';
import { conflict, notFound } from '../core/errors';
import { AuditService } from '../core/platform.services';
import { PrismaService } from '../core/prisma.service';
import { joinCode } from '../identity/verification.service';
import { syncCampusRoles, tempPassword } from './campus.service';

/** Never a real mailbox: these people sign in with their username. */
export const ISSUED_DOMAIN = 'accounts.faith.invalid';

@Injectable()
export class AccountsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  private async username(wanted: string | undefined, name: string) {
    const free = async (u: string) => !(await this.prisma.db.userProfile.findUnique({ where: { username: u }, select: { userId: true } }));
    if (wanted) {
      if (!(await free(wanted))) throw conflict('USERNAME_TAKEN');
      return wanted;
    }
    const base = slugify(name).replace(/-/g, '_').slice(0, 20) || 'faith';
    for (let i = 0; i < 8; i++) {
      const candidate = `${base}_${randomBytes(2).toString('hex')}`;
      if (await free(candidate)) return candidate;
    }
    return `faith_${randomBytes(6).toString('hex')}`;
  }

  async issue(actorId: string, body: z.infer<typeof accountIssueBody>) {
    const org = body.orgId ? await this.prisma.db.organization.findUnique({ where: { id: body.orgId } }) : null;
    if (body.orgId && !org) throw notFound('ORGANIZATION_NOT_FOUND');
    if (org && org.status !== 'VERIFIED') throw conflict('ORGANIZATION_NOT_VERIFIED');
    const username = await this.username(body.username, body.name);
    const password = body.password ?? tempPassword();
    const passwordHash = await hash(password);
    const roles = await this.prisma.db.role.findMany({ where: { key: { in: ['customer', ...body.roles] } }, select: { id: true } });
    const now = new Date();
    const runsOrg = !!(body.orgId || body.newOrg);

    const made = await this.prisma.tx(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: `${username}@${ISSUED_DOMAIN}`, passwordHash, emailVerifiedAt: now, onboardingCompletedAt: now, mustChangePassword: body.mustChange,
          locale: 'uz', activeWorkspace: runsOrg ? 'campus' : 'buyer',
          profile: { create: { displayName: body.name, username } },
          roles: { create: roles.map((r) => ({ roleId: r.id, grantedById: actorId })) },
        },
      });
      let orgId = org?.id ?? null;
      if (body.newOrg) {
        const campus = (CAMPUS_ORG_TYPES as readonly string[]).includes(body.newOrg.type);
        const created = await tx.organization.create({
          data: {
            name: body.newOrg.name, type: body.newOrg.type, slug: uniqueSlug(body.newOrg.name), status: 'VERIFIED', verifiedAt: now, accessPaidAt: now,
            joinCode: campus ? joinCode() : null,
          },
        });
        orgId = created.id;
      }
      if (orgId) {
        // Handing over a login lets the organization in, paid or not: that is the founder's call.
        // Whoever applied stays the owner; a login for an existing organization runs it beside them.
        await tx.organizationMember.create({ data: { orgId, userId: user.id, role: body.newOrg ? 'OWNER' : 'ADMIN' } });
        await syncCampusRoles(tx, user.id);
        await tx.organization.update({ where: { id: orgId }, data: { loginsIssuedAt: now, accessPaidAt: org?.accessPaidAt ?? now } });
        const owners = await tx.organizationMember.findMany({ where: { orgId, role: 'OWNER', userId: { not: user.id } }, select: { userId: true } });
        if (owners.length) {
          await tx.notification.createMany({ data: owners.map((o) => ({ userId: o.userId, kind: 'campus.logins_ready', params: { name: org?.name ?? '' }, href: `/app/campus/org/${orgId}` })) });
        }
      }
      await this.audit.record({ actor: { id: actorId }, action: 'account.issued', resourceType: 'User', resourceId: user.id, metadata: { username, roles: body.roles, orgId } }, tx);
      return { id: user.id, orgId };
    });
    return { ...made, name: body.name, username, password, mustChange: body.mustChange };
  }

  async list() {
    const rows = await this.prisma.db.user.findMany({
      where: { email: { endsWith: `@${ISSUED_DOMAIN}` }, status: { not: 'DELETED' } }, orderBy: { createdAt: 'desc' }, take: 300,
      select: {
        id: true, status: true, createdAt: true, mustChangePassword: true, profile: { select: { displayName: true, username: true } },
        roles: { select: { role: { select: { key: true } } } }, memberships: { select: { role: true, org: { select: { id: true, name: true } } } },
        sessions: { orderBy: { lastSeenAt: 'desc' }, take: 1, select: { lastSeenAt: true } },
      },
    });
    return rows.map((u) => ({
      id: u.id, status: u.status, createdAt: u.createdAt, waiting: u.mustChangePassword, name: u.profile?.displayName ?? '', username: u.profile?.username ?? '',
      roles: u.roles.map((r) => r.role.key).filter((k) => (STAFF_ROLES as readonly string[]).includes(k)), orgs: u.memberships.map((m) => ({ ...m.org, role: m.role })),
      lastSeenAt: u.sessions[0]?.lastSeenAt ?? null,
    }));
  }

  /** Only for logins made here: a person's own account is theirs alone. */
  async resetPassword(actorId: string, userId: string) {
    const user = await this.prisma.db.user.findUnique({ where: { id: userId }, include: { profile: true } });
    if (!user || !user.email.endsWith(`@${ISSUED_DOMAIN}`) || user.status === 'DELETED') throw notFound();
    const password = tempPassword();
    const passwordHash = await hash(password);
    await this.prisma.tx(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, twoFactorSecret: null, twoFactorEnabledAt: null, twoFactorBackupHashes: [] } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record({ actor: { id: actorId }, action: 'account.password_reset', resourceType: 'User', resourceId: userId }, tx);
    });
    return { name: user.profile?.displayName ?? '', username: user.profile?.username ?? '', password, mustChange: true };
  }
}
