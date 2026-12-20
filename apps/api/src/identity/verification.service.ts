/**
 * Verification with real documents.
 *
 * A person proves who they are with an ID (passport or ID card) and a selfie holding it; an
 * organization with its state registration, licence or accreditation. Every submission runs
 * automatic checks at once (document set, duplicate files across accounts, PINFL structure and
 * birth date, expiry, name, tax number, a domain the organization has proven it controls), and,
 * when an AI key is configured, Claude reads the documents and compares them with what was typed.
 * A reviewer sees the files and every check, and makes the decision.
 */
import { Injectable } from '@nestjs/common';
import { CAMPUS_ORG_TYPES, ORG_APPLICATION, type OrgTypeKey } from '@faith/config';
import { Prisma, type Organization } from '@faith/database';
import type { verificationBody } from '@faith/validators';
import { createHash, randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { z } from 'zod';
import { reviewDocuments, type ReviewFile } from '../ai/claude';
import { StorageService } from '../core/adapters';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { logger } from '../core/logger';
import { AuditService } from '../core/platform.services';
import { PrismaService } from '../core/prisma.service';

export type Check = { key: string; result: 'pass' | 'warn' | 'fail' | 'skip'; detail?: string };
type Body = z.infer<typeof verificationBody>;
type Details = Body['details'];

const DOC_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
/** Claude reads images up to this size; larger ones are left to the reviewer. */
const AI_IMAGE_MAX = 5 * 1024 * 1024;
const AI_PDF_MAX = 20 * 1024 * 1024;

/** Which documents a person's request needs (an organization's are in ORG_APPLICATION): every group must be met by at least one of its kinds. */
const REQUIRED: Record<string, string[][]> = {
  IDENTITY: [['passport', 'id_card'], ['selfie']],
  SELLER: [['passport', 'id_card', 'registration', 'license', 'tax']],
  BRAND: [['registration', 'license', 'tax', 'authority']],
  DEVELOPER: [['passport', 'id_card', 'registration']],
};

/** The answers this kind of organization is asked for, and nothing else. */
export function applicationAnswers(type: string, raw: Record<string, unknown>): Record<string, string> {
  const spec = ORG_APPLICATION[type as OrgTypeKey];
  const out: Record<string, string> = {};
  for (const f of spec?.fields ?? []) {
    const v = raw[f.key];
    if (f.column || typeof v !== 'string' || !v.trim()) continue;
    const text = v.trim();
    if (f.type === 'number' && !/^\d{1,9}$/.test(text)) throw badRequest('FIELD_INVALID', { field: f.key });
    if (f.type === 'url' && !/^https?:\/\/\S+\.\S+$/i.test(text)) throw badRequest('FIELD_INVALID', { field: f.key });
    if (f.type === 'select' && !f.options?.includes(text)) throw badRequest('FIELD_INVALID', { field: f.key });
    out[f.key] = text;
  }
  return out;
}

const isCampus = (type: string) => (CAMPUS_ORG_TYPES as readonly string[]).includes(type);

/** A date that exists, from y-m-d parts. */
function realDate(y: number, m: number, d: number) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt : null;
}

/**
 * JShShIR (PINFL), 14 digits: century and sex, birth date as DDMMYY, district, serial, and a
 * check digit. Returns the birth date it encodes, or null when the structure is wrong.
 */
export function pinflBirthDate(pinfl: string): Date | null {
  if (!/^\d{14}$/.test(pinfl)) return null;
  const c = Number(pinfl[0]);
  const century = c === 1 || c === 2 ? 1800 : c === 3 || c === 4 ? 1900 : c === 5 || c === 6 ? 2000 : null;
  if (century === null) return null;
  return realDate(century + Number(pinfl.slice(5, 7)), Number(pinfl.slice(3, 5)), Number(pinfl.slice(1, 3)));
}

/** The check digit as most Uzbek validators compute it: weights 7, 3, 1 repeated, sum mod 10. */
export function pinflChecksumOk(pinfl: string) {
  const w = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(pinfl[i]) * w[i % 3]!;
  return sum % 10 === Number(pinfl[13]);
}

const tokens = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\s]/gu, ' ').split(/\s+/).filter((t) => t.length > 1);

@Injectable()
export class VerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  private async read(key: string, keep: number): Promise<{ sha256: string; data: Buffer | null; size: number }> {
    const stream: Readable = await this.storage.store.open(key);
    const hash = createHash('sha256');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of stream) {
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      hash.update(b);
      size += b.length;
      if (size <= keep) chunks.push(b);
    }
    return { sha256: hash.digest('hex'), data: size <= keep ? Buffer.concat(chunks) : null, size };
  }

  // --- Sending -------------------------------------------------------------------------------

  async submit(userId: string, body: Body) {
    const db = this.prisma.db;
    let org: Organization | null = null;
    if (body.orgId) {
      const m = await db.organizationMember.findUnique({ where: { orgId_userId: { orgId: body.orgId, userId } }, include: { org: true } });
      if (!m) throw notFound('ORGANIZATION_NOT_FOUND');
      if (m.role !== 'OWNER' && m.role !== 'ADMIN') throw forbidden('ORG_ROLE_REQUIRED');
      org = m.org;
    }
    if (body.kind === 'ORGANIZATION' && !org) throw badRequest('ORGANIZATION_REQUIRED');
    if (org?.status === 'VERIFIED' && body.kind === 'ORGANIZATION') throw conflict('ALREADY_VERIFIED');
    const open = await db.verificationRequest.findFirst({ where: { userId, kind: body.kind, status: 'PENDING', orgId: body.orgId ?? null } });
    if (open) throw conflict('VERIFICATION_PENDING');

    // An organization answers the questions and sends the documents its own kind needs.
    const spec = org && body.kind === 'ORGANIZATION' ? ORG_APPLICATION[org.type as OrgTypeKey] : null;
    let answers: Record<string, string> = {};
    let legal: { legalName?: string; tin?: string; licenseNumber?: string } = {};
    if (org && spec) {
      answers = { ...applicationAnswers(org.type, (org.details ?? {}) as Record<string, unknown>), ...applicationAnswers(org.type, body.application ?? {}) };
      const typed = body.details ?? {};
      legal = {
        legalName: typed.legalName ?? org.legalName ?? undefined, tin: typed.tin ?? org.tin ?? undefined, licenseNumber: typed.licenseNumber ?? org.licenseNumber ?? undefined,
      };
      const missing = spec.fields.filter((f) => f.required && !(f.column ? legal[f.key as keyof typeof legal] : answers[f.key])).map((f) => f.key);
      if (missing.length) throw badRequest('DETAILS_REQUIRED', { fields: missing });
    }

    const groups = spec ? spec.documents.filter((d) => d.required).map((d) => [...d.kinds]) : REQUIRED[body.kind] ?? [];
    const kinds = new Set(body.documents.map((d) => d.kind));
    if (groups.some((g) => !g.some((k) => kinds.has(k as never)))) throw badRequest('DOCUMENTS_REQUIRED');

    const uploads = await db.upload.findMany({ where: { id: { in: body.documents.map((d) => d.uploadId) } } });
    const docs: { kind: string; key: string; mime: string; name: string; size: number; sha256: string }[] = [];
    for (const d of body.documents) {
      const u = uploads.find((x) => x.id === d.uploadId);
      if (!u || u.ownerId !== userId) throw notFound('UPLOAD_NOT_FOUND');
      // Documents are uploaded as private evidence: never a public image address.
      if (!DOC_TYPES.has(u.mime) || !u.storageKey.startsWith('private/')) throw badRequest('UNSUPPORTED_FILE_TYPE');
      const { sha256, size } = await this.read(u.storageKey, 0);
      docs.push({ kind: d.kind, key: u.storageKey, mime: u.mime, name: u.filename, size, sha256 });
    }

    const checks = await this.checks(userId, body, org, docs);
    const request = await this.prisma.tx(async (tx) => {
      const r = await tx.verificationRequest.create({
        data: {
          userId, kind: body.kind, orgId: org?.id ?? null,
          evidence: { note: body.note ?? null, details: { ...answers, ...body.details } } as Prisma.InputJsonValue,
          checks: checks as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.verificationDocument.createMany({
        data: docs.map((d) => ({ requestId: r.id, userId, kind: d.kind, fileKey: d.key, fileMime: d.mime, fileName: d.name, sizeBytes: d.size, sha256: d.sha256 })),
      });
      if (org && body.kind === 'ORGANIZATION') await tx.organization.update({ where: { id: org.id }, data: { status: 'PENDING', details: answers, ...legal } });
      const reviewers = await tx.userRole.findMany({
        where: { role: { permissions: { some: { permission: { key: 'admin.verification.review' } } } }, user: { status: 'ACTIVE' } },
        select: { userId: true }, distinct: ['userId'], take: 50,
      });
      if (reviewers.length) {
        await tx.notification.createMany({
          data: reviewers.map((x) => ({ userId: x.userId, kind: 'verification.submitted', params: { kind: body.kind, name: org?.name ?? '' }, href: '/admin/verifications' })),
        });
      }
      return r;
    });
    await this.audit.record({ actor: { id: userId }, action: 'verification.submitted', resourceType: 'VerificationRequest', resourceId: request.id, metadata: { kind: body.kind, documents: docs.length } });
    // Reading the documents takes a while; it runs after the answer and adds its notes to the checks.
    void this.aiReview(request.id).catch((err) => logger.warn({ err: (err as Error).message, id: request.id }, 'document review failed'));
    return { id: request.id, status: request.status, kind: request.kind, createdAt: request.createdAt };
  }

  private async checks(
    userId: string, body: Body, org: Organization | null,
    docs: { kind: string; mime: string; size: number; sha256: string }[],
  ): Promise<Check[]> {
    const db = this.prisma.db;
    const out: Check[] = [{ key: 'documents', result: 'pass', detail: docs.map((d) => d.kind).join(', ') }];
    const d: Details = body.details ?? {};

    // The same file sent from another account is the strongest sign of a borrowed identity.
    const dupes = await db.verificationDocument.findMany({
      where: { sha256: { in: docs.map((x) => x.sha256) }, userId: { not: userId } },
      select: { userId: true }, distinct: ['userId'], take: 10,
    });
    out.push(dupes.length ? { key: 'duplicate_files', result: 'fail', detail: String(dupes.length) } : { key: 'duplicate_files', result: 'pass' });
    const tiny = docs.filter((x) => x.mime !== 'application/pdf' && x.size < 30 * 1024);
    out.push(tiny.length ? { key: 'image_quality', result: 'warn', detail: tiny.map((x) => x.kind).join(', ') } : { key: 'image_quality', result: 'pass' });

    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, createdAt: true, profile: { select: { displayName: true } }, _count: { select: { accounts: true } } },
    });
    out.push({ key: 'email_proven', result: user._count.accounts > 0 ? 'pass' : 'warn' });
    out.push({ key: 'account_age', result: Date.now() - user.createdAt.getTime() > 86_400_000 ? 'pass' : 'warn' });

    if (body.kind === 'IDENTITY' || body.kind === 'SELLER' || body.kind === 'DEVELOPER') {
      if (d.pinfl) {
        const born = pinflBirthDate(d.pinfl);
        if (!born) out.push({ key: 'pinfl', result: 'fail', detail: 'structure' });
        else {
          const typed = d.birthDate ? new Date(`${d.birthDate}T00:00:00Z`) : null;
          if (typed && typed.getTime() !== born.getTime()) out.push({ key: 'pinfl', result: 'fail', detail: 'birth_date' });
          else out.push({ key: 'pinfl', result: pinflChecksumOk(d.pinfl) ? 'pass' : 'warn', detail: pinflChecksumOk(d.pinfl) ? undefined : 'checksum' });
        }
        const same = await db.verificationRequest.findFirst({
          where: { userId: { not: userId }, status: { in: ['PENDING', 'APPROVED'] }, evidence: { path: ['details', 'pinfl'], equals: d.pinfl } },
          select: { id: true },
        });
        out.push({ key: 'duplicate_identity', result: same ? 'fail' : 'pass' });
      } else out.push({ key: 'pinfl', result: 'skip' });

      if (d.birthDate) {
        const age = (Date.now() - new Date(`${d.birthDate}T00:00:00Z`).getTime()) / (365.25 * 86_400_000);
        out.push({ key: 'age', result: age >= 16 && age <= 110 ? 'pass' : 'warn', detail: String(Math.floor(age)) });
      }
      if (d.documentExpiry) {
        const left = new Date(`${d.documentExpiry}T23:59:59Z`).getTime() - Date.now();
        out.push({ key: 'expiry', result: left < 0 ? 'fail' : left < 30 * 86_400_000 ? 'warn' : 'pass' });
      } else out.push({ key: 'expiry', result: 'warn', detail: 'not_given' });
      if (d.documentNumber) {
        // Uzbek passports and ID cards: two letters and seven digits (AA1234567, AD1234567).
        out.push({ key: 'document_number', result: /^[A-Z]{2}\d{7}$/.test(d.documentNumber.replace(/\s/g, '').toUpperCase()) ? 'pass' : 'warn' });
      }
      if (d.fullName && user.profile?.displayName) {
        const a = new Set(tokens(d.fullName));
        const shared = tokens(user.profile.displayName).filter((t) => a.has(t));
        out.push({ key: 'name_match', result: shared.length > 0 ? 'pass' : 'warn' });
      }
    }

    if (org) {
      const tin = d.tin ?? org.tin;
      if (tin) {
        // A company's STIR has nine digits and starts with 2 or 3; a sole proprietor uses a PINFL.
        const shape = /^[23]\d{8}$/.test(tin) || /^\d{14}$/.test(tin);
        out.push({ key: 'tin', result: shape ? 'pass' : 'warn' });
        const other = await db.organization.findFirst({ where: { tin, id: { not: org.id }, status: { in: ['VERIFIED', 'PENDING'] } }, select: { id: true } });
        out.push({ key: 'duplicate_tin', result: other ? 'fail' : 'pass' });
      } else out.push({ key: 'tin', result: 'warn', detail: 'not_given' });
      if (isCampus(org.type)) out.push({ key: 'license', result: org.licenseNumber || d.licenseNumber ? 'pass' : 'warn' });
      out.push({ key: 'domain', result: org.domainVerifiedAt ? 'pass' : 'warn', detail: org.domain ?? undefined });
      if (org.domain) {
        const host = user.email.split('@')[1]?.toLowerCase() ?? '';
        out.push({ key: 'email_domain', result: host === org.domain || host.endsWith(`.${org.domain}`) ? 'pass' : 'warn' });
      }
      const missing = (['logoKey', 'about', 'address', 'phone', 'email'] as const).filter((k) => !org![k]);
      out.push({ key: 'brand_complete', result: missing.length ? 'warn' : 'pass', detail: missing.join(', ') || undefined });
    }
    return out;
  }

  /** Claude reads the ID or certificate and notes anything that does not fit. Adds to the checks. */
  private async aiReview(requestId: string) {
    const db = this.prisma.db;
    const r = await db.verificationRequest.findUnique({ where: { id: requestId }, include: { documents: true, org: true } });
    if (!r) return;
    const files: ReviewFile[] = [];
    for (const doc of r.documents) {
      if (doc.kind === 'selfie') continue;
      const limit = doc.fileMime === 'application/pdf' ? AI_PDF_MAX : AI_IMAGE_MAX;
      if (doc.sizeBytes > limit) continue;
      const { data } = await this.read(doc.fileKey, limit);
      if (data) files.push({ mime: doc.fileMime, data, kind: doc.kind });
    }
    const evidence = (r.evidence ?? {}) as { details?: Record<string, unknown> };
    const context = r.org
      ? `An organization (${r.org.type}) named "${r.org.name}" asks to be verified. Legal name typed: ${r.org.legalName ?? 'not given'}.`
      : `A person asks to verify their identity (${r.kind}).`;
    const review = await reviewDocuments(files, evidence.details ?? {}, context);
    if (!review) return;
    const notes: Check[] = [
      { key: 'ai_readable', result: review.readable ? 'pass' : 'fail' },
      { key: 'ai_match', result: review.matchesDetails === 'yes' ? 'pass' : review.matchesDetails === 'no' ? 'fail' : 'warn', detail: review.matchesDetails },
      { key: 'ai_editing', result: review.signsOfEditing ? 'warn' : 'pass' },
    ];
    if (review.concerns.length) notes.push({ key: 'ai_concerns', result: 'warn', detail: review.concerns.join(' · ').slice(0, 1500) });
    const extracted = { fullName: review.fullName, documentNumber: review.documentNumber, birthDate: review.birthDate, expiryDate: review.expiryDate, organizationName: review.organizationName, registrationNumber: review.registrationNumber, documentTypes: review.documentTypes };
    const prior = (r.checks as unknown as Check[]) ?? [];
    await db.verificationRequest.update({
      where: { id: r.id },
      data: {
        checks: [...prior.filter((c) => !c.key.startsWith('ai_')), ...notes] as unknown as Prisma.InputJsonValue,
        evidence: { ...(r.evidence as object), extracted } as Prisma.InputJsonValue,
      },
    });
  }

  /** The person's own requests: status and decision, never the internal checks. */
  async mine(userId: string) {
    const rows = await this.prisma.db.verificationRequest.findMany({
      where: { userId }, orderBy: { createdAt: 'desc' }, take: 30,
      include: { documents: { select: { id: true, kind: true, fileName: true, createdAt: true } }, org: { select: { id: true, name: true, slug: true } } },
    });
    return rows.map((r) => ({ id: r.id, kind: r.kind, status: r.status, decisionNote: r.decisionNote, decidedAt: r.decidedAt, createdAt: r.createdAt, org: r.org, documents: r.documents }));
  }

  /** A document file, for the person who sent it and for reviewers. */
  async documentFile(id: string, userId: string, reviewer: boolean) {
    const doc = await this.prisma.db.verificationDocument.findUnique({ where: { id } });
    if (!doc || (doc.userId !== userId && !reviewer)) throw notFound('DOCUMENT_NOT_FOUND');
    // Someone else's passport is opened only by a reviewer, and every opening is on the record.
    if (doc.userId !== userId) {
      await this.audit.record({ actor: { id: userId }, action: 'verification.document_viewed', resourceType: 'VerificationDocument', resourceId: id, metadata: { requestId: doc.requestId, kind: doc.kind } });
    }
    return { key: doc.fileKey, mime: doc.fileMime, name: doc.fileName };
  }

  // --- Reviewing ------------------------------------------------------------------------------

  async queue(status?: 'PENDING' | 'APPROVED' | 'REJECTED') {
    const rows = await this.prisma.db.verificationRequest.findMany({
      where: { status: status ?? 'PENDING' },
      orderBy: { createdAt: status && status !== 'PENDING' ? 'desc' : 'asc' },
      take: 100,
      include: {
        user: { select: { id: true, email: true, createdAt: true, profile: { select: { displayName: true, username: true } } } },
        org: true,
        documents: { select: { id: true, kind: true, fileName: true, fileMime: true, sizeBytes: true } },
      },
    });
    return rows;
  }

  /**
   * The reviewer's decision. Approving an organization verifies it; a university or learning
   * centre then becomes a campus: its owners get the university workspace, its teachers and
   * students their own, and it gets a join code for students.
   */
  async decide(actorId: string, id: string, approve: boolean, note?: string) {
    const v = await this.prisma.db.verificationRequest.findUnique({ where: { id }, include: { org: { include: { members: true } }, user: { select: { profile: { select: { displayName: true } } } } } });
    if (!v || v.status !== 'PENDING') throw notFound();
    if (!approve && !note) throw badRequest('REASON_REQUIRED');
    const now = new Date();
    await this.prisma.tx(async (tx) => {
      const claimed = await tx.verificationRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: approve ? 'APPROVED' : 'REJECTED', reviewerId: actorId, decisionNote: note ?? null, decidedAt: now },
      });
      if (claimed.count !== 1) throw conflict('ALREADY_DECIDED');
      if (v.org && v.kind === 'ORGANIZATION') {
        const campus = isCampus(v.org.type);
        await tx.organization.update({
          where: { id: v.org.id },
          data: approve
            ? { status: 'VERIFIED', verifiedAt: now, ...(campus && !v.org.joinCode ? { joinCode: joinCode() } : {}) }
            : { status: 'REJECTED' },
        });
        if (approve && campus) {
          for (const m of v.org.members) {
            const key = m.role === 'OWNER' || m.role === 'ADMIN' ? 'university' : m.role === 'TEACHER' ? 'educator' : m.role === 'STUDENT' ? 'student' : null;
            if (key) await grantRole(tx, m.userId, key);
          }
        }
      }
      if (approve && v.kind === 'DEVELOPER') await tx.developerProfile.updateMany({ where: { userId: v.userId }, data: { verifiedAt: now } });
      await tx.notification.create({
        data: {
          userId: v.userId, kind: approve ? 'verification.approved' : 'verification.rejected',
          params: { kind: v.kind, name: v.org?.name ?? v.user.profile?.displayName ?? '', note: note ?? '' },
          href: v.org ? `/app/campus/org/${v.org.id}` : '/app/settings/verification',
        },
      });
      await this.audit.record({ actor: { id: actorId }, action: `verification.${approve ? 'approved' : 'rejected'}`, resourceType: 'VerificationRequest', resourceId: id, metadata: { kind: v.kind, note } }, tx);
    });
    return { id, status: approve ? 'APPROVED' : 'REJECTED' };
  }
}

/** Eight characters people can read aloud: no 0/O or 1/I. */
export function joinCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(8);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

export async function grantRole(tx: Prisma.TransactionClient, userId: string, key: string) {
  const role = await tx.role.findUnique({ where: { key } });
  if (!role) return;
  await tx.userRole.upsert({ where: { userId_roleId: { userId, roleId: role.id } }, update: {}, create: { userId, roleId: role.id } });
}
