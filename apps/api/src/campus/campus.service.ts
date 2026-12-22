/**
 * Campus: universities and learning centres on FAITH.
 *
 * An organization registers with its brand and legal details, proves its domain, and sends its
 * documents for review. Once FAITH verifies it, it runs a campus: teachers, students with logins
 * the university issues, news, events with application forms, competitions, courses and videos.
 * Its members' own products and services appear together in the organization's catalog.
 */
import { Injectable } from '@nestjs/common';
import { CAMPUS_ORG_TYPES, CAMPUS_ROLES, FOUNDER_ROLE } from '@faith/config';
import { Prisma, type OrgRole, type Organization } from '@faith/database';
import type { entryBody, entryDecisionBody, formField, memberUpdateBody, organizationBody, orgBrandBody, orgMemberBody, orgPostBody, studentRow } from '@faith/validators';
import { hash } from '@node-rs/argon2';
import { promises as dns } from 'node:dns';
import { randomBytes, randomInt } from 'node:crypto';
import type { z } from 'zod';
import { slugify, uniqueSlug } from '../core/crypto';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { AuditService, SettingsService } from '../core/platform.services';
import { PrismaService, Tx } from '../core/prisma.service';
import { applicationAnswers, joinCode } from '../identity/verification.service';
import { campusFee } from './access.service';

type Field = z.infer<typeof formField>;
const MANAGERS: OrgRole[] = ['OWNER', 'ADMIN'];
/** People who may publish news, events and competitions and see the applications. */
const EDITORS: OrgRole[] = ['OWNER', 'ADMIN', 'MANAGER', 'TEACHER'];
const STUDENT_DOMAIN = 'students.faith.invalid';
const isCampus = (type: string) => (CAMPUS_ORG_TYPES as readonly string[]).includes(type);

/** The campus role each kind of member holds while the organization is a verified campus. */
const CAMPUS_ROLE: Record<OrgRole, string> = {
  OWNER: 'university', ADMIN: 'university', MANAGER: 'educator', TEACHER: 'educator', MEMBER: 'student', STUDENT: 'student',
};

/**
 * Brings someone's campus roles in line with their memberships: one membership in a verified
 * campus gives its role; leaving the last one takes it away.
 */
export async function syncCampusRoles(tx: Tx, userId: string) {
  const memberships = await tx.organizationMember.findMany({
    where: { userId, org: { status: 'VERIFIED', type: { in: [...CAMPUS_ORG_TYPES] } } },
    select: { role: true },
  });
  const want = new Set(memberships.map((m) => CAMPUS_ROLE[m.role]));
  for (const key of CAMPUS_ROLES) {
    const role = await tx.role.findUnique({ where: { key } });
    if (!role) continue;
    if (want.has(key)) await tx.userRole.upsert({ where: { userId_roleId: { userId, roleId: role.id } }, update: {}, create: { userId, roleId: role.id } });
    else await tx.userRole.deleteMany({ where: { userId, roleId: role.id } });
  }
}

/** A password people can type from a printed sheet: three groups, no look-alike characters. */
export function tempPassword() {
  const a = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const group = () => Array.from({ length: 4 }, () => a[randomInt(a.length)]).join('');
  return `${group()}-${group()}-${group()}`;
}

/** Verified, and with someone still in it: an organization whose people were all removed is not shown. */
const PUBLIC_ORG = { status: 'VERIFIED', members: { some: { user: { status: { not: 'DELETED' } } } } } satisfies Prisma.OrganizationWhereInput;

const brandSelect = {
  id: true, slug: true, name: true, type: true, status: true, verifiedAt: true, legalName: true, tagline: true, about: true,
  logoKey: true, coverKey: true, email: true, phone: true, website: true, country: true, city: true, address: true,
  foundedYear: true, socials: true, domain: true, domainVerifiedAt: true,
} satisfies Prisma.OrganizationSelect;

const productCard = {
  id: true, slug: true, title: true, summary: true, type: true, currency: true, coverKey: true, tags: true, priceFromMinor: true,
  ratingCount: true, ratingSum: true, salesCount: true,
  store: { select: { slug: true, name: true } }, category: { select: { slug: true, names: true } },
} satisfies Prisma.ProductSelect;

const postCard = {
  id: true, slug: true, kind: true, title: true, coverKey: true, startsAt: true, endsAt: true, location: true, onlineUrl: true,
  acceptEntries: true, applyBy: true, capacity: true, prize: true, membersOnly: true, resultsAt: true, createdAt: true, status: true,
  org: { select: { slug: true, name: true, logoKey: true, verifiedAt: true } },
  _count: { select: { entries: true } },
} satisfies Prisma.OrgPostSelect;

@Injectable()
export class CampusService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly settings: SettingsService) {}

  // --- Helpers ------------------------------------------------------------------------------

  private async membership(orgId: string, userId: string, roles?: OrgRole[]) {
    const m = await this.prisma.db.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId } }, include: { org: true } });
    if (!m) {
      // The founder runs every organization as its owner would, without being listed among its people.
      const [org, founder] = await Promise.all([
        this.prisma.db.organization.findUnique({ where: { id: orgId } }),
        this.prisma.db.userRole.count({ where: { userId, role: { key: FOUNDER_ROLE } } }),
      ]);
      if (!org || !founder) throw notFound('ORGANIZATION_NOT_FOUND');
      return { orgId, userId, role: 'OWNER' as OrgRole, org, studentNumber: null, department: null, group: null, title: null, createdAt: org.createdAt };
    }
    if (roles && !roles.includes(m.role)) throw forbidden('ORG_ROLE_REQUIRED');
    return m;
  }

  private async assertCampus(org: Organization) {
    if (!isCampus(org.type)) throw badRequest('NOT_A_CAMPUS');
    if (org.status !== 'VERIFIED') throw conflict('ORGANIZATION_NOT_VERIFIED');
    // Where FAITH charges for joining, logins and join codes start once it has been paid.
    if (!org.accessPaidAt && (await campusFee(this.settings, org.type))) throw conflict('CAMPUS_PAYMENT_REQUIRED');
  }

  private async isMember(orgId: string, userId?: string) {
    if (!userId) return false;
    return !!(await this.prisma.db.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId } }, select: { userId: true } }));
  }

  // --- Organizations --------------------------------------------------------------------------

  async create(userId: string, body: z.infer<typeof organizationBody>) {
    // Pictures are set through setImage, from the person's own uploads only.
    const { socials, details, logoKey: _logo, coverKey: _cover, ...rest } = body;
    const org = await this.prisma.db.organization.create({
      data: {
        ...rest, socials: (socials ?? {}) as Prisma.InputJsonValue, slug: uniqueSlug(body.name), details: applicationAnswers(body.type, details ?? {}),
        members: { create: { userId, role: 'OWNER' } },
      },
    });
    await this.audit.record({ actor: { id: userId }, action: 'org.created', resourceType: 'Organization', resourceId: org.id, metadata: { type: org.type } });
    return org;
  }

  async mine(userId: string) {
    const rows = await this.prisma.db.organizationMember.findMany({
      where: { userId }, orderBy: { createdAt: 'asc' },
      include: { org: { select: { ...brandSelect, joinCode: true, _count: { select: { members: true } } } } },
    });
    return rows.map((m) => ({ ...m.org, joinCode: MANAGERS.includes(m.role) ? m.org.joinCode : null, memberRole: m.role }));
  }

  /** Everything the people running the organization see and change. */
  async manage(orgId: string, userId: string) {
    const m = await this.membership(orgId, userId);
    const db = this.prisma.db;
    const [roles, courses, posts, videos, verification] = await Promise.all([
      db.organizationMember.groupBy({ by: ['role'], where: { orgId }, _count: true }),
      db.course.count({ where: { orgId } }),
      db.orgPost.count({ where: { orgId } }),
      db.video.count({ where: { orgId } }),
      db.verificationRequest.findFirst({ where: { orgId, kind: 'ORGANIZATION' }, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, decisionNote: true, createdAt: true, decidedAt: true } }),
    ]);
    const manager = MANAGERS.includes(m.role);
    return {
      ...m.org,
      joinCode: manager ? m.org.joinCode : null,
      domainToken: manager ? m.org.domainToken : null,
      myRole: m.role,
      campus: isCampus(m.org.type),
      counts: { members: Object.fromEntries(roles.map((r) => [r.role, r._count])), courses, posts, videos },
      verification,
    };
  }

  /** A verified organization's name and legal identity are fixed: a change goes through support. */
  async update(orgId: string, userId: string, body: z.infer<typeof orgBrandBody>) {
    const m = await this.membership(orgId, userId, MANAGERS);
    const { socials, logoKey: _logo, coverKey: _cover, ...rest } = body;
    const data: Prisma.OrganizationUpdateInput = { ...rest, ...(socials ? { socials: socials as Prisma.InputJsonValue } : {}) };
    if (m.org.status === 'VERIFIED' || m.org.status === 'PENDING') {
      for (const k of ['name', 'legalName', 'tin', 'licenseNumber'] as const) {
        if (k in body && body[k] !== undefined && body[k] !== m.org[k]) throw conflict('VERIFIED_FIELDS_LOCKED');
      }
    }
    const org = await this.prisma.db.organization.update({ where: { id: orgId }, data });
    await this.audit.record({ actor: { id: userId }, action: 'org.updated', resourceType: 'Organization', resourceId: orgId, metadata: { fields: Object.keys(body) } });
    return org;
  }

  /** The logo or cover: one of the manager's own public image uploads, or none. */
  async setImage(orgId: string, userId: string, which: 'logo' | 'cover', uploadId: string | null) {
    await this.membership(orgId, userId, MANAGERS);
    let key: string | null = null;
    if (uploadId) {
      const u = await this.prisma.db.upload.findUnique({ where: { id: uploadId } });
      if (!u || u.ownerId !== userId) throw notFound('UPLOAD_NOT_FOUND');
      if (!u.storageKey.startsWith('public/') || !u.mime.startsWith('image/')) throw badRequest('UNSUPPORTED_FILE_TYPE');
      key = u.storageKey;
    }
    await this.prisma.db.organization.update({ where: { id: orgId }, data: which === 'logo' ? { logoKey: key } : { coverKey: key } });
    return { [which === 'logo' ? 'logoKey' : 'coverKey']: key };
  }

  /** Starts domain proof: the organization adds a DNS TXT record with this value. */
  async setDomain(orgId: string, userId: string, domain: string) {
    await this.membership(orgId, userId, MANAGERS);
    const taken = await this.prisma.db.organization.findFirst({ where: { domain, domainVerifiedAt: { not: null }, id: { not: orgId } }, select: { id: true } });
    if (taken) throw conflict('DOMAIN_TAKEN');
    const token = `faith-verify=${randomBytes(16).toString('hex')}`;
    return this.prisma.db.organization.update({
      where: { id: orgId }, data: { domain, domainToken: token, domainVerifiedAt: null },
      select: { domain: true, domainToken: true, domainVerifiedAt: true },
    });
  }

  /**
   * Looks the record up in public DNS, at the domain itself and at _faith.<domain>. Only DNS is
   * read: FAITH never fetches an address someone typed, so this cannot reach internal services.
   */
  async checkDomain(orgId: string, userId: string) {
    const m = await this.membership(orgId, userId, MANAGERS);
    const { domain, domainToken } = m.org;
    if (!domain || !domainToken) throw badRequest('DOMAIN_NOT_SET');
    const found: string[] = [];
    for (const name of [domain, `_faith.${domain}`]) {
      const records = await dns.resolveTxt(name).catch(() => [] as string[][]);
      for (const r of records) found.push(r.join(''));
    }
    if (!found.some((v) => v.trim() === domainToken)) return { verified: false, domain, expected: domainToken, seen: found.slice(0, 10) };
    await this.prisma.db.organization.update({ where: { id: orgId }, data: { domainVerifiedAt: new Date() } });
    await this.audit.record({ actor: { id: userId }, action: 'org.domain_verified', resourceType: 'Organization', resourceId: orgId, metadata: { domain } });
    return { verified: true, domain };
  }

  async rotateJoinCode(orgId: string, userId: string, off = false) {
    const m = await this.membership(orgId, userId, MANAGERS);
    await this.assertCampus(m.org);
    return this.prisma.db.organization.update({ where: { id: orgId }, data: { joinCode: off ? null : joinCode() }, select: { joinCode: true } });
  }

  // --- People -----------------------------------------------------------------------------------

  async members(orgId: string, userId: string, role?: string, q?: string) {
    await this.membership(orgId, userId, [...EDITORS]);
    const where: Prisma.OrganizationMemberWhereInput = { orgId };
    if (role && ['OWNER', 'ADMIN', 'MANAGER', 'MEMBER', 'TEACHER', 'STUDENT'].includes(role)) where.role = role as OrgRole;
    if (q) {
      where.OR = [
        { user: { profile: { displayName: { contains: q, mode: 'insensitive' } } } },
        { user: { profile: { username: { contains: q.toLowerCase() } } } },
        { studentNumber: { contains: q } },
        { group: { contains: q, mode: 'insensitive' } },
      ];
    }
    const rows = await this.prisma.db.organizationMember.findMany({
      where, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }], take: 500,
      include: { user: { select: { id: true, email: true, mustChangePassword: true, sessions: { orderBy: { lastSeenAt: 'desc' }, take: 1, select: { lastSeenAt: true } }, profile: { select: { displayName: true, username: true } } } } },
    });
    return rows.map((r) => ({
      userId: r.userId, role: r.role, studentNumber: r.studentNumber, department: r.department, group: r.group, title: r.title, createdAt: r.createdAt,
      name: r.user.profile?.displayName ?? '', username: r.user.profile?.username ?? '',
      /** Accounts the organization made itself; only those can have their password reset by it. */
      managed: r.user.email.endsWith(`@${STUDENT_DOMAIN}`), firstLoginPending: r.user.mustChangePassword,
      lastSeenAt: r.user.sessions[0]?.lastSeenAt ?? null,
    }));
  }

  /** Adds someone who already has an account. The answer is the same for unknown addresses. */
  async addMember(orgId: string, actorId: string, body: z.infer<typeof orgMemberBody>) {
    const m = await this.membership(orgId, actorId, MANAGERS);
    const target = await this.prisma.db.user.findUnique({ where: { email: body.email } });
    if (!target || target.status !== 'ACTIVE') return { status: 'invited_if_registered' };
    // Adding is not a way round the rules for changing someone: the owner stays the owner, and
    // only the owner makes or changes an admin.
    const current = await this.prisma.db.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId: target.id } }, select: { role: true } });
    if (current?.role === 'OWNER') throw badRequest('CANNOT_CHANGE_OWNER');
    if ((body.role === 'ADMIN' || current?.role === 'ADMIN') && m.role !== 'OWNER') throw forbidden('OWNER_REQUIRED');
    await this.prisma.tx(async (tx) => {
      await tx.organizationMember.upsert({
        where: { orgId_userId: { orgId, userId: target.id } },
        update: { role: body.role, title: body.title, department: body.department },
        create: { orgId, userId: target.id, role: body.role, title: body.title, department: body.department },
      });
      await syncCampusRoles(tx, target.id);
      await tx.notification.create({ data: { userId: target.id, kind: 'org.added', params: { name: m.org.name, role: body.role }, href: '/app/campus' } });
    });
    await this.audit.record({ actor: { id: actorId }, action: 'org.member_added', resourceType: 'Organization', resourceId: orgId, metadata: { targetId: target.id, role: body.role } });
    return { status: 'invited_if_registered' };
  }

  async updateMember(orgId: string, actorId: string, targetId: string, body: z.infer<typeof memberUpdateBody>) {
    const m = await this.membership(orgId, actorId, MANAGERS);
    const target = await this.prisma.db.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId: targetId } } });
    if (!target) throw notFound();
    if (target.role === 'OWNER' && body.role) throw badRequest('CANNOT_CHANGE_OWNER');
    if (body.role && (body.role === 'ADMIN' || target.role === 'ADMIN') && m.role !== 'OWNER') throw forbidden('OWNER_REQUIRED');
    await this.prisma.tx(async (tx) => {
      await tx.organizationMember.update({ where: { orgId_userId: { orgId, userId: targetId } }, data: body });
      await syncCampusRoles(tx, targetId);
    });
    return { status: 'ok' };
  }

  async removeMember(orgId: string, actorId: string, targetId: string) {
    const m = await this.membership(orgId, actorId, MANAGERS);
    const target = await this.prisma.db.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId: targetId } } });
    if (!target) throw notFound();
    if (target.role === 'OWNER') throw badRequest('CANNOT_REMOVE_OWNER');
    if (target.role === 'ADMIN' && m.role !== 'OWNER' && targetId !== actorId) throw forbidden('OWNER_REQUIRED');
    await this.prisma.tx(async (tx) => {
      await tx.organizationMember.delete({ where: { orgId_userId: { orgId, userId: targetId } } });
      await syncCampusRoles(tx, targetId);
    });
    await this.audit.record({ actor: { id: actorId }, action: 'org.member_removed', resourceType: 'Organization', resourceId: orgId, metadata: { targetId } });
    return { status: 'ok' };
  }

  private async freeUsername(name: string) {
    const base = slugify(name).replace(/-/g, '_').slice(0, 18) || 'student';
    for (let i = 0; i < 8; i++) {
      const candidate = `${base}_${randomBytes(3).toString('hex').slice(0, 5)}`;
      if (!(await this.prisma.db.userProfile.findUnique({ where: { username: candidate }, select: { userId: true } }))) return candidate;
    }
    return `student_${randomBytes(6).toString('hex')}`;
  }

  /**
   * Issues logins for students. Each gets a username and a one-time password, shown here once;
   * the first sign-in asks them to choose their own. A row with the email of an existing account
   * adds that account instead, with no new password.
   */
  async createStudents(orgId: string, actorId: string, rows: z.infer<typeof studentRow>[]) {
    const m = await this.membership(orgId, actorId, MANAGERS);
    await this.assertCampus(m.org);
    const customer = await this.prisma.db.role.findUniqueOrThrow({ where: { key: 'customer' } });
    const out: { name: string; username: string; password: string | null; status: 'created' | 'existing' }[] = [];
    for (const row of rows) {
      const existing = row.email ? await this.prisma.db.user.findUnique({ where: { email: row.email }, include: { profile: true } }) : null;
      if (existing && existing.status === 'ACTIVE') {
        await this.prisma.tx(async (tx) => {
          await tx.organizationMember.upsert({
            where: { orgId_userId: { orgId, userId: existing.id } },
            update: { studentNumber: row.studentNumber, department: row.department, group: row.group },
            create: { orgId, userId: existing.id, role: 'STUDENT', studentNumber: row.studentNumber, department: row.department, group: row.group },
          });
          await syncCampusRoles(tx, existing.id);
          await tx.notification.create({ data: { userId: existing.id, kind: 'org.added', params: { name: m.org.name, role: 'STUDENT' }, href: '/app/campus' } });
        });
        out.push({ name: row.name, username: existing.profile?.username ?? '', password: null, status: 'existing' });
        continue;
      }
      const username = await this.freeUsername(row.name);
      const password = tempPassword();
      await this.prisma.tx(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: row.email && !existing ? row.email : `${username}@${STUDENT_DOMAIN}`,
            passwordHash: await hash(password), emailVerifiedAt: new Date(), mustChangePassword: true, onboardingCompletedAt: new Date(),
            activeWorkspace: 'campus', locale: 'uz',
            profile: { create: { displayName: row.name, username } },
            roles: { create: { roleId: customer.id } },
          },
        });
        await tx.organizationMember.create({ data: { orgId, userId: user.id, role: 'STUDENT', studentNumber: row.studentNumber, department: row.department, group: row.group } });
        await syncCampusRoles(tx, user.id);
      });
      out.push({ name: row.name, username, password, status: 'created' });
    }
    await this.audit.record({ actor: { id: actorId }, action: 'org.students_created', resourceType: 'Organization', resourceId: orgId, metadata: { created: out.filter((o) => o.status === 'created').length, existing: out.filter((o) => o.status === 'existing').length } });
    return { students: out };
  }

  /** Only for logins the organization made itself: a real person's own account is theirs alone. */
  async resetStudentPassword(orgId: string, actorId: string, targetId: string) {
    const m = await this.membership(orgId, actorId, MANAGERS);
    await this.assertCampus(m.org);
    const target = await this.prisma.db.organizationMember.findUnique({ where: { orgId_userId: { orgId, userId: targetId } }, include: { user: { include: { profile: true } } } });
    if (!target || !target.user.email.endsWith(`@${STUDENT_DOMAIN}`)) throw notFound();
    const password = tempPassword();
    await this.prisma.db.user.update({ where: { id: targetId }, data: { passwordHash: await hash(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null } });
    await this.prisma.db.session.updateMany({ where: { userId: targetId, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.record({ actor: { id: actorId }, action: 'org.student_password_reset', resourceType: 'User', resourceId: targetId, metadata: { orgId } });
    return { username: target.user.profile?.username ?? '', password };
  }

  /** A student joins their university with the code it handed out. */
  async join(userId: string, code: string) {
    const org = await this.prisma.db.organization.findUnique({ where: { joinCode: code } });
    if (!org || org.status !== 'VERIFIED' || !isCampus(org.type)) throw notFound('JOIN_CODE_INVALID');
    await this.prisma.tx(async (tx) => {
      await tx.organizationMember.upsert({ where: { orgId_userId: { orgId: org.id, userId } }, update: {}, create: { orgId: org.id, userId, role: 'STUDENT' } });
      await syncCampusRoles(tx, userId);
      await tx.user.update({ where: { id: userId }, data: { activeWorkspace: 'campus' } });
    });
    return { slug: org.slug, name: org.name };
  }

  async leave(orgId: string, userId: string) {
    const m = await this.membership(orgId, userId);
    if (m.role === 'OWNER') throw badRequest('CANNOT_REMOVE_OWNER');
    await this.prisma.tx(async (tx) => {
      await tx.organizationMember.delete({ where: { orgId_userId: { orgId, userId } } });
      await syncCampusRoles(tx, userId);
    });
    return { status: 'ok' };
  }

  // --- News, events, competitions --------------------------------------------------------------------

  async orgPosts(orgId: string, userId: string) {
    await this.membership(orgId, userId, [...EDITORS]);
    return this.prisma.db.orgPost.findMany({ where: { orgId }, orderBy: { createdAt: 'desc' }, take: 200, select: postCard });
  }

  private postData(body: z.infer<typeof orgPostBody>) {
    if (body.startsAt && body.endsAt && body.endsAt < body.startsAt) throw badRequest('INVALID_DATES');
    const keys = new Set<string>();
    for (const f of body.formFields) {
      if (keys.has(f.key)) throw badRequest('DUPLICATE_FIELD');
      keys.add(f.key);
      if (f.type === 'select' && !f.options?.length) throw badRequest('FIELD_OPTIONS_REQUIRED');
    }
    return { ...body, formFields: body.formFields as unknown as Prisma.InputJsonValue };
  }

  async createPost(orgId: string, userId: string, body: z.infer<typeof orgPostBody>) {
    const m = await this.membership(orgId, userId, [...EDITORS]);
    // Until FAITH verifies the organization, what it writes stays a draft.
    if (body.status === 'PUBLISHED' && m.org.status !== 'VERIFIED') throw conflict('ORGANIZATION_NOT_VERIFIED');
    const post = await this.prisma.db.orgPost.create({ data: { ...this.postData(body), orgId, authorId: userId, slug: uniqueSlug(body.title) } });
    await this.audit.record({ actor: { id: userId }, action: 'org.post_created', resourceType: 'OrgPost', resourceId: post.id, metadata: { kind: post.kind } });
    return post;
  }

  private async editablePost(postId: string, userId: string) {
    const post = await this.prisma.db.orgPost.findUnique({ where: { id: postId }, include: { org: true } });
    if (!post) throw notFound();
    await this.membership(post.orgId, userId, [...EDITORS]);
    return post;
  }

  async updatePost(postId: string, userId: string, body: z.infer<typeof orgPostBody>) {
    const post = await this.editablePost(postId, userId);
    if (body.status === 'PUBLISHED' && post.org.status !== 'VERIFIED') throw conflict('ORGANIZATION_NOT_VERIFIED');
    return this.prisma.db.orgPost.update({ where: { id: postId }, data: this.postData(body) });
  }

  async deletePost(postId: string, userId: string) {
    await this.editablePost(postId, userId);
    await this.prisma.db.orgPost.delete({ where: { id: postId } });
    return { status: 'ok' };
  }

  async entries(postId: string, userId: string) {
    const post = await this.editablePost(postId, userId);
    const rows = await this.prisma.db.orgPostEntry.findMany({
      where: { postId }, orderBy: [{ rank: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }], take: 2000,
      include: { user: { select: { email: true, profile: { select: { displayName: true, username: true } }, memberships: { where: { orgId: post.orgId }, select: { role: true, studentNumber: true, group: true, department: true } } } } },
    });
    return {
      post: { id: post.id, slug: post.slug, kind: post.kind, title: post.title, formFields: post.formFields, capacity: post.capacity, resultsAt: post.resultsAt },
      entries: rows.map((e) => ({
        id: e.id, status: e.status, answers: e.answers, submissionUrl: e.submissionUrl, hasFile: !!e.submissionKey, note: e.note, score: e.score, rank: e.rank,
        createdAt: e.createdAt, decidedAt: e.decidedAt,
        person: {
          name: e.user.profile?.displayName ?? '', username: e.user.profile?.username ?? '',
          email: e.user.email.endsWith(`@${STUDENT_DOMAIN}`) ? null : e.user.email, member: e.user.memberships[0] ?? null,
        },
      })),
    };
  }

  /** Applications as a spreadsheet (CSV, UTF-8 with BOM so Excel reads Uzbek and Russian letters). */
  async entriesCsv(postId: string, userId: string) {
    const { post, entries } = await this.entries(postId, userId);
    const fields = (post.formFields as unknown as Field[]) ?? [];
    const cell = (v: unknown) => {
      const s = v === null || v === undefined ? '' : String(v);
      // A leading = + - @ would run as a formula in a spreadsheet.
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const head = ['name', 'username', 'email', 'student_number', 'group', 'status', 'score', 'rank', 'submitted', ...fields.map((f) => f.label), 'submission_url'];
    const lines = entries.map((e) => {
      const answers = (e.answers ?? {}) as Record<string, unknown>;
      return [e.person.name, e.person.username, e.person.email, e.person.member?.studentNumber, e.person.member?.group, e.status, e.score, e.rank, e.createdAt.toISOString(), ...fields.map((f) => answers[f.key]), e.submissionUrl].map(cell).join(',');
    });
    return { filename: `${post.slug}.csv`, body: `\uFEFF${[head.map(cell).join(','), ...lines].join('\r\n')}` };
  }

  async entryFile(entryId: string, userId: string) {
    const e = await this.prisma.db.orgPostEntry.findUnique({ where: { id: entryId }, include: { post: true } });
    if (!e || !e.submissionKey) throw notFound();
    if (e.userId !== userId) await this.membership(e.post.orgId, userId, [...EDITORS]);
    const upload = await this.prisma.db.upload.findUnique({ where: { storageKey: e.submissionKey }, select: { mime: true, filename: true } });
    return { key: e.submissionKey, mime: upload?.mime ?? 'application/octet-stream', filename: upload?.filename ?? 'submission' };
  }

  async decideEntry(entryId: string, userId: string, body: z.infer<typeof entryDecisionBody>) {
    const e = await this.prisma.db.orgPostEntry.findUnique({ where: { id: entryId }, include: { post: true } });
    if (!e) throw notFound();
    await this.membership(e.post.orgId, userId, [...EDITORS]);
    const updated = await this.prisma.db.orgPostEntry.update({
      where: { id: entryId },
      data: { ...body, ...(body.status && body.status !== e.status ? { decidedAt: new Date() } : {}) },
    });
    if (body.status && body.status !== e.status && body.status !== 'SUBMITTED') {
      await this.prisma.db.notification.create({
        data: { userId: e.userId, kind: `entry.${body.status.toLowerCase()}`, params: { title: e.post.title }, href: `/news/${e.post.slug}` },
      });
    }
    return updated;
  }

  async publishResults(postId: string, userId: string, publish: boolean) {
    const post = await this.editablePost(postId, userId);
    if (post.kind !== 'COMPETITION') throw badRequest('NOT_A_COMPETITION');
    const updated = await this.prisma.db.orgPost.update({ where: { id: postId }, data: { resultsAt: publish ? new Date() : null } });
    if (publish) {
      const people = await this.prisma.db.orgPostEntry.findMany({ where: { postId, status: { not: 'WITHDRAWN' } }, select: { userId: true } });
      if (people.length) await this.prisma.db.notification.createMany({ data: people.map((p) => ({ userId: p.userId, kind: 'competition.results', params: { title: post.title }, href: `/news/${post.slug}` })) });
    }
    return updated;
  }

  // --- Public pages -------------------------------------------------------------------------------------

  directory(type?: string, q?: string) {
    const where: Prisma.OrganizationWhereInput = { ...PUBLIC_ORG };
    if (type && ['BUSINESS', 'BRAND', 'AGENCY', 'STUDIO', 'UNIVERSITY', 'LEARNING_CENTER', 'NONPROFIT'].includes(type)) where.type = type as Organization['type'];
    if (q) where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { city: { contains: q, mode: 'insensitive' } }];
    return this.prisma.db.organization.findMany({
      where, orderBy: { verifiedAt: 'desc' }, take: 100,
      select: { ...brandSelect, _count: { select: { members: true, courses: true } } },
    });
  }

  private async memberIds(orgId: string) {
    return (await this.prisma.db.organizationMember.findMany({ where: { orgId }, select: { userId: true } })).map((m) => m.userId);
  }

  async publicOrg(slug: string, viewerId?: string) {
    const org = await this.prisma.db.organization.findUnique({ where: { slug }, select: { ...brandSelect, joinCode: false } });
    if (!org) throw notFound('ORGANIZATION_NOT_FOUND');
    const member = await this.isMember(org.id, viewerId);
    if (!member && !(await this.prisma.db.organization.count({ where: { id: org.id, ...PUBLIC_ORG } }))) throw notFound('ORGANIZATION_NOT_FOUND');
    const db = this.prisma.db;
    const ids = await this.memberIds(org.id);
    const [roles, courses, posts, videos, products] = await Promise.all([
      db.organizationMember.groupBy({ by: ['role'], where: { orgId: org.id }, _count: true }),
      db.course.findMany({
        where: { orgId: org.id, status: 'PUBLISHED' }, orderBy: { updatedAt: 'desc' }, take: 12,
        select: { slug: true, title: true, summary: true, level: true, membersFree: true, product: { select: { priceFromMinor: true, currency: true } }, creator: { select: { profile: { select: { displayName: true } } } }, _count: { select: { enrollments: true } } },
      }),
      db.orgPost.findMany({ where: { orgId: org.id, status: 'PUBLISHED', ...(member ? {} : { membersOnly: false }) }, orderBy: { createdAt: 'desc' }, take: 12, select: postCard }),
      db.video.findMany({
        where: { orgId: org.id, status: 'VISIBLE', visibility: member ? { in: ['PUBLIC', 'MEMBERS'] } : 'PUBLIC' }, orderBy: { createdAt: 'desc' }, take: 8,
        select: { id: true, title: true, thumbKey: true, durationSec: true, views: true, createdAt: true },
      }),
      db.product.findMany({ where: { status: 'PUBLISHED', store: { ownerId: { in: ids }, status: 'ACTIVE' } }, orderBy: { salesCount: 'desc' }, take: 8, select: productCard }),
    ]);
    const count = (r: OrgRole) => roles.find((x) => x.role === r)?._count ?? 0;
    return {
      ...org, member,
      counts: { teachers: count('TEACHER') + count('MANAGER'), students: count('STUDENT') + count('MEMBER'), staff: count('OWNER') + count('ADMIN') },
      courses, posts, videos, products,
    };
  }

  /** What the organization's members sell: their products and their services, side by side. */
  async catalog(slug: string) {
    const org = await this.prisma.db.organization.findFirst({ where: { slug, ...PUBLIC_ORG }, select: { id: true, name: true, slug: true } });
    if (!org) throw notFound('ORGANIZATION_NOT_FOUND');
    const ids = await this.memberIds(org.id);
    const [products, services] = await Promise.all([
      this.prisma.db.product.findMany({ where: { status: 'PUBLISHED', store: { ownerId: { in: ids }, status: 'ACTIVE' } }, orderBy: { createdAt: 'desc' }, take: 120, select: productCard }),
      this.prisma.db.serviceListing.findMany({
        where: { status: 'PUBLISHED', freelancerId: { in: ids } }, orderBy: { createdAt: 'desc' }, take: 60,
        select: { slug: true, title: true, summary: true, currency: true, tags: true, packages: { select: { priceMinor: true }, orderBy: { priceMinor: 'asc' }, take: 1 }, freelancer: { select: { profile: { select: { displayName: true, username: true } } } } },
      }),
    ]);
    return { org: { name: org.name, slug: org.slug }, products, services };
  }

  async news(opts: { kind?: string; org?: string; page: number; upcoming?: boolean }) {
    const where: Prisma.OrgPostWhereInput = { status: 'PUBLISHED', membersOnly: false, org: { ...PUBLIC_ORG, ...(opts.org ? { slug: opts.org } : {}) } };
    if (opts.kind && ['NEWS', 'EVENT', 'COMPETITION'].includes(opts.kind)) where.kind = opts.kind as 'NEWS';
    if (opts.upcoming) where.OR = [{ startsAt: { gte: new Date() } }, { endsAt: { gte: new Date() } }];
    const pageSize = 24;
    const [items, total] = await Promise.all([
      this.prisma.db.orgPost.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (opts.page - 1) * pageSize, take: pageSize, select: postCard }),
      this.prisma.db.orgPost.count({ where }),
    ]);
    return { items, total, page: opts.page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  private async readablePost(slug: string, viewerId?: string) {
    const post = await this.prisma.db.orgPost.findUnique({ where: { slug }, include: { org: { select: brandSelect } } });
    if (!post) throw notFound();
    const member = await this.isMember(post.orgId, viewerId);
    const editor = member && viewerId ? !!(await this.prisma.db.organizationMember.findFirst({ where: { orgId: post.orgId, userId: viewerId, role: { in: EDITORS } } })) : false;
    if (!editor && (post.status !== 'PUBLISHED' || post.org.status !== 'VERIFIED')) throw notFound();
    if (post.membersOnly && !member) throw forbidden('MEMBERS_ONLY');
    return { post, member, editor };
  }

  async newsPost(slug: string, viewerId?: string) {
    const { post, member, editor } = await this.readablePost(slug, viewerId);
    const db = this.prisma.db;
    const [mine, taken, results] = await Promise.all([
      viewerId ? db.orgPostEntry.findUnique({ where: { postId_userId: { postId: post.id, userId: viewerId } }, select: { id: true, status: true, answers: true, submissionUrl: true, score: true, rank: true, note: true, createdAt: true } }) : null,
      db.orgPostEntry.count({ where: { postId: post.id, status: { in: ['SUBMITTED', 'ACCEPTED'] } } }),
      post.kind === 'COMPETITION' && post.resultsAt
        ? db.orgPostEntry.findMany({
            where: { postId: post.id, rank: { not: null } }, orderBy: { rank: 'asc' }, take: 50,
            select: { rank: true, score: true, user: { select: { profile: { select: { displayName: true, username: true } } } } },
          })
        : [],
    ]);
    const now = new Date();
    const open = post.acceptEntries && (!post.applyBy || post.applyBy > now) && !(post.kind !== 'NEWS' && post.endsAt && post.endsAt < now);
    return {
      ...post, member, editor, mine, taken, open,
      full: !!post.capacity && taken >= post.capacity,
      results: results.map((r) => ({ rank: r.rank, score: r.score, name: r.user.profile?.displayName ?? '', username: r.user.profile?.username ?? '' })),
    };
  }

  private cleanAnswers(fields: Field[], raw: Record<string, string | boolean | number>) {
    const out: Record<string, string | boolean | number> = {};
    for (const f of fields) {
      const v = raw[f.key];
      const empty = v === undefined || v === null || v === '' || (f.type === 'checkbox' && v !== true);
      if (empty) {
        if (f.required) throw badRequest('FIELD_REQUIRED', { field: f.key });
        continue;
      }
      const s = String(v).trim().slice(0, 4000);
      if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw badRequest('FIELD_INVALID', { field: f.key });
      if (f.type === 'phone' && !/^\+?[0-9 ()-]{7,20}$/.test(s)) throw badRequest('FIELD_INVALID', { field: f.key });
      if (f.type === 'url' && !/^https?:\/\/\S+$/i.test(s)) throw badRequest('FIELD_INVALID', { field: f.key });
      if (f.type === 'number' && !Number.isFinite(Number(s))) throw badRequest('FIELD_INVALID', { field: f.key });
      if (f.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw badRequest('FIELD_INVALID', { field: f.key });
      if (f.type === 'select' && !f.options?.includes(s)) throw badRequest('FIELD_INVALID', { field: f.key });
      out[f.key] = f.type === 'checkbox' ? true : f.type === 'number' ? Number(s) : s;
    }
    return out;
  }

  /** An application to an event, or an entry in a competition. Places left decide waitlisting. */
  async apply(slug: string, userId: string, body: z.infer<typeof entryBody>) {
    const { post } = await this.readablePost(slug, userId);
    if (post.kind === 'NEWS' || !post.acceptEntries) throw conflict('APPLICATIONS_CLOSED');
    const now = new Date();
    if ((post.applyBy && post.applyBy < now) || (post.endsAt && post.endsAt < now)) throw conflict('APPLICATIONS_CLOSED');
    const answers = this.cleanAnswers((post.formFields as unknown as Field[]) ?? [], body.answers);
    let submissionKey: string | null = null;
    if (body.uploadId) {
      const upload = await this.prisma.db.upload.findUnique({ where: { id: body.uploadId } });
      if (!upload || upload.ownerId !== userId) throw notFound('UPLOAD_NOT_FOUND');
      submissionKey = upload.storageKey;
    }
    return this.prisma.tx(async (tx) => {
      // One application at a time per event: the row lock keeps the place count honest.
      await tx.$queryRaw`SELECT "id" FROM "OrgPost" WHERE "id" = ${post.id} FOR UPDATE`;
      const prior = await tx.orgPostEntry.findUnique({ where: { postId_userId: { postId: post.id, userId } } });
      if (prior && prior.status !== 'WITHDRAWN') {
        if (prior.status !== 'SUBMITTED' && prior.status !== 'WAITLISTED') throw conflict('ALREADY_APPLIED');
        return tx.orgPostEntry.update({ where: { id: prior.id }, data: { answers, submissionUrl: body.submissionUrl, ...(submissionKey ? { submissionKey } : {}) } });
      }
      const taken = await tx.orgPostEntry.count({ where: { postId: post.id, status: { in: ['SUBMITTED', 'ACCEPTED'] } } });
      const status = post.capacity && taken >= post.capacity ? 'WAITLISTED' : 'SUBMITTED';
      const data = { answers, submissionUrl: body.submissionUrl, submissionKey, status: status as 'SUBMITTED' | 'WAITLISTED', note: null, score: null, rank: null, decidedAt: null };
      const entry = prior
        ? await tx.orgPostEntry.update({ where: { id: prior.id }, data: { ...data, createdAt: new Date() } })
        : await tx.orgPostEntry.create({ data: { ...data, postId: post.id, userId } });
      await tx.notification.create({ data: { userId: post.authorId, kind: 'entry.new', params: { title: post.title }, href: `/app/campus/posts/${post.id}` } });
      return entry;
    });
  }

  async withdraw(slug: string, userId: string) {
    const { post } = await this.readablePost(slug, userId);
    const { count } = await this.prisma.db.orgPostEntry.updateMany({ where: { postId: post.id, userId, status: { in: ['SUBMITTED', 'WAITLISTED', 'ACCEPTED'] } }, data: { status: 'WITHDRAWN' } });
    if (!count) throw notFound();
    return { status: 'ok' };
  }

  myEntries(userId: string) {
    return this.prisma.db.orgPostEntry.findMany({
      where: { userId }, orderBy: { createdAt: 'desc' }, take: 100,
      select: { id: true, status: true, score: true, rank: true, createdAt: true, post: { select: postCard } },
    });
  }

  /** A member's campus: each verified organization they belong to, with what is new there. */
  async home(userId: string) {
    const [memberships, entries] = await Promise.all([
      this.prisma.db.organizationMember.findMany({
        where: { userId }, orderBy: { createdAt: 'asc' },
        include: { org: { select: { ...brandSelect, joinCode: true } } },
      }),
      this.myEntries(userId),
    ]);
    const db = this.prisma.db;
    const now = new Date();
    const campuses = await Promise.all(memberships.map(async (m) => {
      const orgId = m.org.id;
      const verified = m.org.status === 'VERIFIED';
      const [news, events, competitions, courses, videos] = verified ? await Promise.all([
        db.orgPost.findMany({ where: { orgId, status: 'PUBLISHED', kind: 'NEWS' }, orderBy: { createdAt: 'desc' }, take: 5, select: postCard }),
        db.orgPost.findMany({ where: { orgId, status: 'PUBLISHED', kind: 'EVENT', OR: [{ startsAt: null }, { startsAt: { gte: new Date(now.getTime() - 86_400_000) } }] }, orderBy: { startsAt: 'asc' }, take: 6, select: postCard }),
        db.orgPost.findMany({ where: { orgId, status: 'PUBLISHED', kind: 'COMPETITION' }, orderBy: { createdAt: 'desc' }, take: 6, select: postCard }),
        db.course.findMany({
          where: { orgId, status: 'PUBLISHED' }, orderBy: { updatedAt: 'desc' }, take: 12,
          select: { id: true, slug: true, title: true, summary: true, membersFree: true, creator: { select: { profile: { select: { displayName: true } } } }, enrollments: { where: { userId }, select: { completedAt: true, _count: { select: { progress: true } } } }, sections: { select: { _count: { select: { lessons: true } } } } },
        }),
        db.video.findMany({ where: { orgId, status: 'VISIBLE' }, orderBy: { createdAt: 'desc' }, take: 6, select: { id: true, title: true, thumbKey: true, durationSec: true, views: true, createdAt: true } }),
      ]) : [[], [], [], [], []];
      return {
        org: { ...m.org, joinCode: MANAGERS.includes(m.role) ? m.org.joinCode : null }, role: m.role,
        member: { studentNumber: m.studentNumber, department: m.department, group: m.group, title: m.title },
        news, events, competitions, videos,
        courses: courses.map((c) => {
          const lessons = c.sections.reduce((a, s) => a + s._count.lessons, 0);
          const done = c.enrollments[0]?._count.progress ?? 0;
          return { id: c.id, slug: c.slug, title: c.title, summary: c.summary, membersFree: c.membersFree, teacher: c.creator.profile?.displayName ?? '', lessons, done, completed: !!c.enrollments[0]?.completedAt, enrolled: c.enrollments.length > 0 };
        }),
      };
    }));
    return { campuses, entries: entries.slice(0, 20) };
  }
}
