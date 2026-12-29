import { Injectable } from '@nestjs/common';
import { Prisma } from '@faith/database';
import type { communityBody, courseBody, creatorProfileBody, lessonBody, postBody } from '@faith/validators';
import type { z } from 'zod';
import { uniqueSlug } from '../core/crypto';
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../core/errors';
import { DrmService } from '../core/drm.service';
import { MediaService, rooms } from '../core/media.service';
import { EventsService } from '../core/platform.services';
import { PrismaService } from '../core/prisma.service';
import { DEFAULT_CHANNELS } from '../live/chat.service';
import { RealtimeHub } from '../realtime/hub';
import { SafetyService } from '../safety/safety.service';
import { courseAccess, markLessonDone, type CourseRef } from './access';
import { paidUp } from '../live/access';

const author = { select: { id: true, profile: { select: { displayName: true, username: true } } } } as const;

@Injectable()
export class CreatorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsService,
    private readonly drm: DrmService,
    private readonly hub: RealtimeHub,
    private readonly media: MediaService,
    private readonly safety: SafetyService,
  ) {}

  // --- Profiles ------------------------------------------------------------

  async publicCreators(q?: string) {
    const where: Prisma.CreatorProfileWhereInput = q ? { headline: { contains: q, mode: 'insensitive' } } : {};
    const rows = await this.prisma.db.creatorProfile.findMany({
      where,
      take: 48,
      orderBy: { updatedAt: 'desc' },
      include: { user: { select: { id: true, status: true, profile: { select: { displayName: true, username: true, bio: true, country: true } } } } },
    });
    return rows.filter((r) => r.user.status === 'ACTIVE' && r.user.profile);
  }

  async publicCreator(username: string) {
    const profile = await this.prisma.db.userProfile.findUnique({
      where: { username },
      include: { user: { select: { id: true, status: true, creatorProfile: true } } },
    });
    if (!profile || profile.user.status !== 'ACTIVE' || !profile.user.creatorProfile) throw notFound('CREATOR_NOT_FOUND');
    const userId = profile.userId;
    const [courses, communities, stores] = await Promise.all([
      this.prisma.db.course.findMany({ where: { creatorId: userId, status: 'PUBLISHED' }, select: { slug: true, title: true, summary: true, level: true, product: { select: { slug: true } } } }),
      this.prisma.db.community.findMany({ where: { ownerId: userId, visibility: 'PUBLIC' }, select: { slug: true, name: true, description: true, product: { select: { slug: true } } } }),
      this.prisma.db.store.findMany({ where: { ownerId: userId, status: 'ACTIVE' }, select: { slug: true, name: true, tagline: true } }),
    ]);
    return {
      displayName: profile.displayName, username: profile.username, bio: profile.bio, country: profile.country, website: profile.website,
      creator: profile.user.creatorProfile, courses, communities, stores,
    };
  }

  myProfile(userId: string) {
    return this.prisma.db.creatorProfile.findUnique({ where: { userId } });
  }

  saveProfile(userId: string, body: z.infer<typeof creatorProfileBody>) {
    return this.prisma.db.creatorProfile.upsert({ where: { userId }, update: body, create: { ...body, userId } });
  }

  // --- Courses -------------------------------------------------------------

  publicCourses() {
    return this.prisma.db.course.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: { createdAt: 'desc' },
      take: 48,
      select: {
        slug: true, title: true, summary: true, level: true, language: true,
        creator: author,
        product: { select: { slug: true, priceFromMinor: true, currency: true } },
        _count: { select: { enrollments: true } },
      },
    });
  }

  /** The outline is public. Lesson bodies stay server-side unless the viewer has access. */
  async course(slug: string, userId?: string) {
    const c = await this.prisma.db.course.findUnique({
      where: { slug },
      include: {
        creator: author,
        product: { select: { slug: true, priceFromMinor: true, currency: true, status: true } },
        org: { select: { name: true, slug: true, logoKey: true, status: true } },
        sections: { orderBy: { position: 'asc' }, include: { lessons: { orderBy: { position: 'asc' }, include: { quiz: { select: { id: true } } } } } },
      },
    });
    // Unpublished, a course stays open to its author and to whoever already has access (a buyer, a member).
    if (!c || (c.status !== 'PUBLISHED' && c.creatorId !== userId && !(userId && c.status !== 'ARCHIVED' && await this.hasAccess(c, userId)))) throw notFound('COURSE_NOT_FOUND');
    const [why, enrollment] = userId
      ? await Promise.all([
          courseAccess(this.prisma.db, c, userId),
          this.prisma.db.enrollment.findUnique({ where: { courseId_userId: { courseId: c.id, userId } }, include: { progress: { select: { lessonId: true } } } }),
        ])
      : [null, null];
    const access = why !== null;
    const done = new Set(enrollment?.progress.map((p) => p.lessonId));
    return {
      ...c,
      org: c.org?.status === 'VERIFIED' ? { name: c.org.name, slug: c.org.slug, logoKey: c.org.logoKey } : null,
      access,
      accessBy: why,
      enrolled: !!enrollment,
      completedAt: enrollment?.completedAt ?? null,
      sections: c.sections.map((s) => ({
        ...s,
        lessons: s.lessons.map((l) => {
          const open = access || l.isPreview;
          return {
            id: l.id, title: l.title, durationSec: l.durationSec, isPreview: l.isPreview, completed: done.has(l.id), locked: !open,
            body: open ? l.body : null, hasVideo: !!l.videoKey || !!l.drmVideoId, drm: !!l.drmVideoId, hasQuiz: !!l.quiz,
          };
        }),
      })),
    };
  }

  /** A refund revokes the entitlement, which ends paid access here too. */
  private async hasAccess(c: CourseRef, userId: string) {
    return (await courseAccess(this.prisma.db, c, userId)) !== null;
  }

  private async ownedCourse(id: string, userId: string) {
    const c = await this.prisma.db.course.findUnique({ where: { id } });
    if (!c || c.creatorId !== userId) throw notFound('COURSE_NOT_FOUND');
    return c;
  }

  myCourses(userId: string) {
    return this.prisma.db.course.findMany({
      where: { creatorId: userId },
      orderBy: { updatedAt: 'desc' },
      include: { sections: { orderBy: { position: 'asc' }, include: { lessons: { orderBy: { position: 'asc' }, select: { id: true, title: true, isPreview: true, videoKey: true, drmVideoId: true, drmVideo: { select: { status: true } }, quiz: { select: { passPct: true, _count: { select: { questions: true } } } } } } } }, org: { select: { id: true, name: true, slug: true } }, _count: { select: { enrollments: true } } },
    });
  }

  async createCourse(userId: string, body: z.infer<typeof courseBody>) {
    if (body.productId) {
      const product = await this.prisma.db.product.findUnique({ where: { id: body.productId }, include: { store: true } });
      if (!product || product.store.ownerId !== userId) throw notFound('PRODUCT_NOT_FOUND');
    }
    return this.prisma.db.course.create({ data: { ...body, productId: body.productId ?? null, slug: uniqueSlug(body.title), creatorId: userId } });
  }

  async addSection(courseId: string, userId: string, title: string) {
    await this.ownedCourse(courseId, userId);
    const position = await this.prisma.db.courseSection.count({ where: { courseId } });
    return this.prisma.db.courseSection.create({ data: { courseId, title, position } });
  }

  async addLesson(sectionId: string, userId: string, body: z.infer<typeof lessonBody>) {
    const section = await this.prisma.db.courseSection.findUnique({ where: { id: sectionId } });
    if (!section) throw notFound();
    await this.ownedCourse(section.courseId, userId);
    // A lesson may only point at files its own creator uploaded: never at someone else's private key.
    if (body.fileKey) await this.ownUpload({ storageKey: body.fileKey }, userId);
    if (body.videoKey) await this.ownUpload({ storageKey: body.videoKey }, userId, 'video/mp4');
    const position = await this.prisma.db.lesson.count({ where: { sectionId } });
    return this.prisma.db.lesson.create({ data: { ...body, sectionId, position } });
  }

  private async ownUpload(where: { id: string } | { storageKey: string }, userId: string, mime?: string) {
    const upload = await this.prisma.db.upload.findUnique({ where });
    if (!upload || upload.ownerId !== userId) throw notFound('UPLOAD_NOT_FOUND');
    if (mime && upload.mime !== mime) throw badRequest('UNSUPPORTED_FILE_TYPE');
    return upload;
  }

  private async ownedLesson(lessonId: string, userId: string) {
    const lesson = await this.prisma.db.lesson.findUnique({ where: { id: lessonId }, include: { section: { include: { course: true } } } });
    if (!lesson || lesson.section.course.creatorId !== userId) throw notFound('LESSON_NOT_FOUND');
    return lesson;
  }

  /**
   * Attaches an uploaded MP4 to a lesson. The creator says whether it is paid (protected, only for
   * buyers) or free (anyone may watch); left out, the lesson keeps what it had.
   */
  async setLessonVideo(lessonId: string, userId: string, uploadId: string | null, access?: 'paid' | 'free') {
    await this.ownedLesson(lessonId, userId);
    const videoKey = uploadId ? (await this.ownUpload({ id: uploadId }, userId, 'video/mp4')).storageKey : null;
    // A lesson has one video: a plain upload replaces a DRM one, and removing clears both.
    const lesson = await this.prisma.db.lesson.update({
      where: { id: lessonId },
      data: { videoKey, drmVideoId: null, ...(access ? { isPreview: access === 'free' } : {}) },
    });
    return { id: lessonId, hasVideo: !!videoKey, access: lesson.isPreview ? 'free' : 'paid' };
  }

  /**
   * Attaches a video the creator uploaded to the DRM provider. It is paid content by nature, and
   * the lesson then has no plain stream at all, so there is nothing unprotected to fall back to.
   */
  async setLessonDrm(lessonId: string, userId: string, videoId: string) {
    await this.ownedLesson(lessonId, userId);
    const v = await this.drm.refresh(await this.drm.owned(videoId, userId));
    await this.prisma.db.lesson.update({ where: { id: lessonId }, data: { drmVideoId: v.id, videoKey: null, isPreview: false } });
    return { id: lessonId, drm: true, status: v.status };
  }

  async setLessonAccess(lessonId: string, userId: string, access: 'paid' | 'free') {
    await this.ownedLesson(lessonId, userId);
    await this.prisma.db.lesson.update({ where: { id: lessonId }, data: { isPreview: access === 'free' } });
    return { id: lessonId, access };
  }

  /**
   * Where a lesson's video lives, for the streaming route. A preview lesson streams to anyone;
   * every other lesson only to its creator and to people who bought or joined the course.
   */
  async lessonVideo(lessonId: string, userId?: string) {
    const lesson = await this.watchableLesson(lessonId, userId);
    if (!lesson.videoKey) throw notFound('LESSON_NOT_FOUND');
    return { key: lesson.videoKey };
  }

  /** The same checks, for a lesson whose video is under DRM: a fresh player address for this viewer. */
  async lessonPlayback(lessonId: string, userId?: string) {
    const lesson = await this.watchableLesson(lessonId, userId);
    if (!lesson.drmVideoId) throw notFound('LESSON_NOT_FOUND');
    return this.drm.player(lesson.drmVideoId, await this.watermark(userId));
  }

  /**
   * What the DRM player writes over the picture, so a leaked recording points back to its viewer:
   * the public username and the end of the account id, never the email.
   */
  private async watermark(userId?: string) {
    const day = new Date().toISOString().slice(0, 10);
    if (!userId) return `FAITH · ${day}`;
    const p = await this.prisma.db.userProfile.findUnique({ where: { userId }, select: { username: true } });
    return `@${p?.username ?? 'faith'} · ${userId.slice(-6)} · ${day}`;
  }

  private async watchableLesson(lessonId: string, userId?: string) {
    const lesson = await this.prisma.db.lesson.findUnique({ where: { id: lessonId }, include: { section: { include: { course: true } } } });
    const course = lesson?.section.course;
    if (!lesson || !course || (course.status !== 'PUBLISHED' && course.creatorId !== userId && !(userId && course.status !== 'ARCHIVED' && await this.hasAccess(course, userId)))) throw notFound('LESSON_NOT_FOUND');
    if (!lesson.isPreview) {
      if (!userId) throw unauthorized();
      if (!(await this.hasAccess(course, userId))) throw forbidden('COURSE_ACCESS_REQUIRED');
    }
    return lesson;
  }

  async setCoursePublished(id: string, userId: string, published: boolean) {
    const course = await this.ownedCourse(id, userId);
    // A course is archived only by staff (a report, a removed account): its author cannot undo that.
    if (course.status === 'ARCHIVED') throw forbidden('REMOVED_BY_MODERATOR');
    if (published) {
      const lessons = await this.prisma.db.lesson.count({ where: { section: { courseId: id } } });
      if (lessons === 0) throw conflict('COURSE_NEEDS_LESSON');
    }
    return this.prisma.db.course.update({ where: { id }, data: { status: published ? 'PUBLISHED' : 'DRAFT' } });
  }

  async enroll(slug: string, userId: string) {
    const c = await this.prisma.db.course.findUnique({ where: { slug } });
    if (!c || c.status !== 'PUBLISHED') throw notFound('COURSE_NOT_FOUND');
    // A paid course opens by purchase, or free for the members of the organization it belongs to.
    if (c.productId && !(await this.hasAccess(c, userId))) throw forbidden('COURSE_REQUIRES_PURCHASE');
    return this.prisma.tx(async (tx) => {
      const e = await tx.enrollment.upsert({
        where: { courseId_userId: { courseId: c.id, userId } },
        update: {},
        create: { courseId: c.id, userId },
      });
      await this.events.emit(tx, 'course.enrolled', { courseId: c.id, userId, title: c.title });
      return e;
    });
  }

  async completeLesson(lessonId: string, userId: string) {
    const lesson = await this.prisma.db.lesson.findUnique({ where: { id: lessonId }, include: { section: { include: { course: true } } } });
    if (!lesson) throw notFound('LESSON_NOT_FOUND');
    const course = lesson.section.course;
    if (!(await this.hasAccess(course, userId))) throw forbidden('COURSE_ACCESS_REQUIRED');
    // A lesson with a test is done when the test is passed, not when the button is pressed.
    if (await this.prisma.db.lessonQuiz.findUnique({ where: { lessonId }, select: { id: true } })) throw conflict('QUIZ_REQUIRED');
    return markLessonDone(this.prisma.db, course.id, lessonId, userId);
  }

  myEnrollments(userId: string) {
    return this.prisma.db.enrollment.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: { course: { select: { slug: true, title: true } }, _count: { select: { progress: true } } },
    });
  }

  // --- Communities ---------------------------------------------------------

  publicCommunities() {
    return this.prisma.db.community.findMany({
      where: { owner: { status: { not: 'DELETED' } } },
      orderBy: { createdAt: 'desc' },
      take: 48,
      select: {
        slug: true, name: true, description: true, visibility: true,
        owner: author,
        product: { select: { slug: true, priceFromMinor: true, currency: true } },
        _count: { select: { members: true } },
      },
    });
  }

  private async membership(communityId: string, userId?: string) {
    if (!userId) return null;
    const m = await this.prisma.db.communityMember.findUnique({
      where: { communityId_userId: { communityId, userId } }, include: { community: { select: { productId: true, grantPlanKey: true } } },
    });
    if (!m) return null;
    const { community, ...member } = m;
    // A refund, an expired licence or the end of the plan closes a paid community again.
    if (member.status === 'ACTIVE' && member.role === 'MEMBER' && !(await paidUp(this.prisma.db, community, userId))) return { ...member, status: 'LAPSED' as const };
    return member;
  }

  /** Private content is withheld on the server, not hidden by the page. */
  async community(slug: string, userId?: string) {
    const c = await this.prisma.db.community.findUnique({
      where: { slug },
      include: {
        owner: author,
        product: { select: { slug: true, priceFromMinor: true, currency: true } },
        channels: { orderBy: { position: 'asc' } },
        _count: { select: { members: true, posts: true } },
      },
    });
    if (!c) throw notFound('COMMUNITY_NOT_FOUND');
    const member = await this.membership(c.id, userId);
    // Once the owner's account is removed, only people who already joined still reach the community.
    if (member?.status !== 'ACTIVE' && (await this.prisma.db.user.count({ where: { id: c.ownerId, status: 'DELETED' } }))) throw notFound('COMMUNITY_NOT_FOUND');
    const canRead = c.visibility === 'PUBLIC' || (member?.status === 'ACTIVE');
    const authorId = { notIn: await this.safety.hiddenFrom(userId) };
    const [rows, live] = await Promise.all([canRead
      ? this.prisma.db.post.findMany({
          where: { communityId: c.id, status: 'VISIBLE', authorId },
          orderBy: { createdAt: 'desc' },
          take: 30,
          include: {
            author,
            comments: { where: { status: 'VISIBLE', authorId }, orderBy: { createdAt: 'desc' }, take: 50, include: { author } },
          },
        })
      : [],
    this.prisma.db.liveStream.findMany({
      where: { communityId: c.id, status: 'LIVE' }, orderBy: { startedAt: 'desc' }, take: 3, select: { id: true, title: true, startedAt: true },
    })]);
    // Where a video is stored never leaves the server; the page only learns that there is one.
    const posts = rows.map(({ videoKey, drmVideoId, ...p }) => ({ ...p, comments: p.comments.reverse(), hasVideo: !!videoKey || !!drmVideoId, drm: !!drmVideoId }));
    return { ...c, member, canRead, posts, live };
  }

  myCommunities(userId: string) {
    return this.prisma.db.community.findMany({
      where: { OR: [{ ownerId: userId }, { members: { some: { userId, status: 'ACTIVE' } } }] },
      include: { _count: { select: { members: true, posts: true } } },
    });
  }

  async createCommunity(userId: string, body: z.infer<typeof communityBody>, locale = 'uz') {
    if (body.productId) {
      const product = await this.prisma.db.product.findUnique({ where: { id: body.productId }, include: { store: true } });
      if (!product || product.store.ownerId !== userId) throw notFound('PRODUCT_NOT_FOUND');
    }
    return this.prisma.db.community.create({
      data: {
        ...body, productId: body.productId ?? null, slug: uniqueSlug(body.name), ownerId: userId,
        members: { create: { userId, role: 'OWNER' } },
        // One chat and one voice room to start, named in the owner's language.
        channels: {
          create: [
            { name: (DEFAULT_CHANNELS[locale] ?? DEFAULT_CHANNELS.uz!)[0], kind: 'CHAT', position: 0 },
            { name: (DEFAULT_CHANNELS[locale] ?? DEFAULT_CHANNELS.uz!)[1], kind: 'VOICE', position: 100 },
          ],
        },
      },
    });
  }

  async join(slug: string, userId: string) {
    const c = await this.prisma.db.community.findUnique({ where: { slug } });
    if (!c) throw notFound('COMMUNITY_NOT_FOUND');
    if (c.visibility === 'PRIVATE') throw forbidden('COMMUNITY_REQUIRES_MEMBERSHIP');
    const existing = await this.membership(c.id, userId);
    if (existing?.status === 'BANNED') throw forbidden('BANNED_FROM_COMMUNITY');
    if (existing) return existing;
    return this.prisma.db.communityMember.create({ data: { communityId: c.id, userId } });
  }

  private async moderator(communityId: string, userId: string) {
    const m = await this.membership(communityId, userId);
    if (!m || m.role === 'MEMBER' || m.status !== 'ACTIVE') throw forbidden('COMMUNITY_MODERATOR_REQUIRED');
    return m;
  }

  async post(slug: string, userId: string, body: z.infer<typeof postBody>) {
    const c = await this.prisma.db.community.findUnique({ where: { slug } });
    if (!c) throw notFound('COMMUNITY_NOT_FOUND');
    const m = await this.membership(c.id, userId);
    if (m?.status !== 'ACTIVE') throw forbidden('COMMUNITY_MEMBER_REQUIRED');
    const { videoUploadId, drmVideoId, ...rest } = body;
    let videoKey: string | null = null;
    let drmId: string | null = null;
    // Video is the paid content of a VIP channel: only its owner and moderators post it.
    if ((videoUploadId || drmVideoId) && m.role === 'MEMBER') throw forbidden('COMMUNITY_MODERATOR_REQUIRED');
    if (drmVideoId) drmId = (await this.drm.owned(drmVideoId, userId)).id;
    else if (videoUploadId) videoKey = (await this.ownUpload({ id: videoUploadId }, userId, 'video/mp4')).storageKey;
    const created = await this.prisma.db.post.create({
      data: { ...rest, videoKey, drmVideoId: drmId, channelId: rest.channelId ?? null, communityId: c.id, authorId: userId },
    });
    const { videoKey: stored, drmVideoId: storedDrm, ...post } = created;
    return { ...post, hasVideo: !!stored || !!storedDrm, drm: !!storedDrm };
  }

  /** Where a post's video lives, for the streaming route: only for people who can read the community. */
  async postVideo(postId: string, userId?: string) {
    const post = await this.readablePost(postId, userId);
    if (!post.videoKey) throw notFound('POST_NOT_FOUND');
    return { key: post.videoKey };
  }

  async postPlayback(postId: string, userId?: string) {
    const post = await this.readablePost(postId, userId);
    if (!post.drmVideoId) throw notFound('POST_NOT_FOUND');
    return this.drm.player(post.drmVideoId, await this.watermark(userId));
  }

  private async readablePost(postId: string, userId?: string) {
    const post = await this.prisma.db.post.findUnique({ where: { id: postId }, include: { community: true } });
    if (!post || post.status !== 'VISIBLE') throw notFound('POST_NOT_FOUND');
    if (post.community.visibility === 'PRIVATE') {
      if (!userId) throw unauthorized();
      const m = await this.membership(post.communityId, userId);
      if (m?.status !== 'ACTIVE') throw forbidden('COMMUNITY_MEMBER_REQUIRED');
    }
    return post;
  }

  async comment(postId: string, userId: string, body: string) {
    const post = await this.prisma.db.post.findUnique({ where: { id: postId } });
    if (!post) throw notFound('POST_NOT_FOUND');
    const m = await this.membership(post.communityId, userId);
    if (m?.status !== 'ACTIVE') throw forbidden('COMMUNITY_MEMBER_REQUIRED');
    return this.prisma.db.comment.create({ data: { postId, authorId: userId, body } });
  }

  async hidePost(postId: string, userId: string) {
    const post = await this.prisma.db.post.findUnique({ where: { id: postId } });
    if (!post) throw notFound('POST_NOT_FOUND');
    await this.moderator(post.communityId, userId);
    return this.prisma.db.post.update({ where: { id: postId }, data: { status: 'HIDDEN' } });
  }

  async moderateMember(communityId: string, actorId: string, targetId: string, body: { status?: 'ACTIVE' | 'BANNED'; role?: 'MODERATOR' | 'MEMBER' }) {
    await this.moderator(communityId, actorId);
    const target = await this.membership(communityId, targetId);
    if (!target) throw notFound();
    if (target.role === 'OWNER') throw forbidden('CANNOT_MODERATE_OWNER');
    // Moderators look after members; only the owner names moderators or acts on one.
    const actor = await this.prisma.db.communityMember.findUnique({ where: { communityId_userId: { communityId, userId: actorId } }, select: { role: true } });
    const owner = actor?.role === 'OWNER' || (await this.prisma.db.community.count({ where: { id: communityId, ownerId: actorId } })) > 0;
    if (!owner && (body.role !== undefined || target.role === 'MODERATOR')) throw forbidden('OWNER_REQUIRED');
    const updated = await this.prisma.db.communityMember.update({ where: { communityId_userId: { communityId, userId: targetId } }, data: body });
    if (body.status === 'BANNED') {
      // A ban closes the live chat and voice rooms at once, not at the next page load.
      this.hub.revokeCommunity(targetId, communityId);
      const voice = await this.prisma.db.communityChannel.findMany({ where: { communityId, kind: 'VOICE' }, select: { id: true } });
      await Promise.all(voice.map((v) => this.media.removeParticipant(rooms.voice(v.id), targetId)));
    }
    return updated;
  }

  async communityMembers(communityId: string, userId: string) {
    await this.moderator(communityId, userId);
    return this.prisma.db.communityMember.findMany({
      where: { communityId },
      include: { user: author },
      orderBy: { createdAt: 'asc' },
    });
  }

  // --- Dashboard -----------------------------------------------------------

  async overview(userId: string) {
    const [subs, courses, communities, stores, enrolled, members] = await Promise.all([
      this.prisma.db.campaignSubmission.groupBy({ by: ['status'], where: { creatorId: userId }, _count: true }),
      this.prisma.db.course.count({ where: { creatorId: userId } }),
      this.prisma.db.community.count({ where: { ownerId: userId } }),
      this.prisma.db.store.count({ where: { ownerId: userId } }),
      this.prisma.db.enrollment.count({ where: { course: { creatorId: userId } } }),
      this.prisma.db.communityMember.count({ where: { community: { ownerId: userId }, status: 'ACTIVE' } }),
    ]);
    return {
      submissions: Object.fromEntries(subs.map((s) => [s.status, s._count])),
      courses, communities, stores, students: enrolled, members,
    };
  }
}
