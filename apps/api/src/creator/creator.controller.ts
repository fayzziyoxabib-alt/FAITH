import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  commentBody, communityBody, courseBody, creatorProfileBody, drmUploadBody, drmVideoBody, lessonAccessBody, lessonBody, lessonVideoBody,
  memberModerationBody, postBody, sectionBody,
} from '@faith/validators';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Auth, AuthContext, OptionalAuth, Public, RequirePermission, RequirePro } from '../auth/context';
import { StorageService } from '../core/adapters';
import { DrmService } from '../core/drm.service';
import { forbidden } from '../core/errors';
import { AppOnly } from '../auth/app-only';
import { RateLimit } from '../core/rate-limit';
import { isPlayerRequest, pipeVideo } from '../core/video-stream';
import { QText, ZBody } from '../core/zod';
import { CreatorService } from './creator.service';

const publishedBody = z.object({ published: z.boolean() });

@ApiTags('creator')
@Controller()
export class CreatorController {
  constructor(private readonly creator: CreatorService, private readonly storage: StorageService, private readonly drm: DrmService) {}

  // DRM ----------------------------------------------------------------------

  /** Whether paid video goes to the DRM provider; the upload screens choose their path from this. */
  @Public() @Get('drm/config')
  drmConfig() {
    return { enabled: this.drm.enabled };
  }

  /** Step one of a DRM upload. The browser then sends the file straight to the provider. */
  @Post('drm/videos') @RateLimit(30, 3600)
  drmUpload(@Auth() a: AuthContext, @ZBody(drmUploadBody) b: z.infer<typeof drmUploadBody>) {
    if (!a.permissions.has('course.manage') && !a.permissions.has('community.manage')) throw forbidden('MISSING_PERMISSION');
    return this.drm.createUpload(a.user.id, b.title);
  }

  /** How far the provider got with encrypting the video. */
  @Get('drm/videos/:id')
  async drmVideo(@Auth() a: AuthContext, @Param('id') id: string) {
    const v = await this.drm.refresh(await this.drm.owned(id, a.user.id));
    return { id: v.id, status: v.status, durationSec: v.durationSec };
  }

  @Put('creator/lessons/:id/drm-video') @RequirePermission('course.manage')
  setDrmVideo(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(drmVideoBody) b: z.infer<typeof drmVideoBody>) {
    return this.creator.setLessonDrm(id, a.user.id, b.videoId);
  }

  /**
   * A one-time, five-minute player address for a DRM lesson, issued after the same access checks
   * as the plain stream. The watermark names the viewer by username, not email: it is drawn by the
   * provider, and FAITH sends it no more personal data than it needs.
   */
  @Public() @Get('lessons/:id/playback') @AppOnly() @RateLimit(60, 60)
  lessonPlayback(@Param('id') id: string, @OptionalAuth() a?: AuthContext) {
    return this.creator.lessonPlayback(id, a?.user.id);
  }

  @Public() @Get('posts/:id/playback') @AppOnly() @RateLimit(60, 60)
  postPlayback(@Param('id') id: string, @OptionalAuth() a?: AuthContext) {
    return this.creator.postPlayback(id, a?.user.id);
  }

  @Public() @Get('creators')
  creators(@QText('q') q?: string) {
    return this.creator.publicCreators(q);
  }

  @Public() @Get('creators/:username')
  publicCreator(@Param('username') username: string) {
    return this.creator.publicCreator(username);
  }

  @Get('creator/overview')
  overview(@Auth() a: AuthContext) {
    return this.creator.overview(a.user.id);
  }

  @Get('creator/profile')
  profile(@Auth() a: AuthContext) {
    return this.creator.myProfile(a.user.id);
  }

  @Put('creator/profile') @RequirePermission('campaign.participate')
  saveProfile(@Auth() a: AuthContext, @ZBody(creatorProfileBody) b: z.infer<typeof creatorProfileBody>) {
    return this.creator.saveProfile(a.user.id, b);
  }

  // Courses ----------------------------------------------------------------

  @Public() @Get('courses')
  courses() {
    return this.creator.publicCourses();
  }

  @Public() @Get('courses/:slug')
  course(@Param('slug') slug: string, @OptionalAuth() a?: AuthContext) {
    return this.creator.course(slug, a?.user.id);
  }

  @Post('courses/:slug/enroll')
  enroll(@Auth() a: AuthContext, @Param('slug') slug: string) {
    return this.creator.enroll(slug, a.user.id);
  }

  @Post('lessons/:id/complete') @HttpCode(200)
  complete(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.creator.completeLesson(id, a.user.id);
  }

  @Get('learning')
  learning(@Auth() a: AuthContext) {
    return this.creator.myEnrollments(a.user.id);
  }

  @Get('creator/courses') @RequirePermission('course.manage')
  myCourses(@Auth() a: AuthContext) {
    return this.creator.myCourses(a.user.id);
  }

  @Post('creator/courses') @RequirePermission('course.manage')
  createCourse(@Auth() a: AuthContext, @ZBody(courseBody) b: z.infer<typeof courseBody>) {
    return this.creator.createCourse(a.user.id, b);
  }

  @Post('creator/courses/:id/sections') @RequirePermission('course.manage')
  section(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(sectionBody) b: z.infer<typeof sectionBody>) {
    return this.creator.addSection(id, a.user.id, b.title);
  }

  @Post('creator/sections/:id/lessons') @RequirePermission('course.manage')
  lesson(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(lessonBody) b: z.infer<typeof lessonBody>) {
    return this.creator.addLesson(id, a.user.id, b);
  }

  @Put('creator/lessons/:id/video') @RequirePermission('course.manage')
  setVideo(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(lessonVideoBody) b: z.infer<typeof lessonVideoBody>) {
    return this.creator.setLessonVideo(id, a.user.id, b.uploadId, b.access);
  }

  /** Paid (protected, buyers only) or free (anyone may watch). */
  @Put('creator/lessons/:id/access') @RequirePermission('course.manage')
  setAccess(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(lessonAccessBody) b: z.infer<typeof lessonAccessBody>) {
    return this.creator.setLessonAccess(id, a.user.id, b.access);
  }

  @Delete('creator/lessons/:id/video') @RequirePermission('course.manage')
  removeVideo(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.creator.setLessonVideo(id, a.user.id, null);
  }

  /**
   * Lesson video, streamed in slices to the signed-in viewer who has access. Same origin as the
   * site (through its /api rewrite), never cached, and served only to the browser's own video
   * player, so a copied address or a download manager gets nothing.
   */
  @Public() @Get('lessons/:id/stream') @AppOnly() @RateLimit(600, 60)
  async stream(@Param('id') id: string, @OptionalAuth() a: AuthContext | undefined, @Req() req: Request, @Res() res: Response) {
    if (!isPlayerRequest(req.headers)) throw forbidden('PROTECTED_VIDEO');
    const { key } = await this.creator.lessonVideo(id, a?.user.id);
    return this.pipeVideo(key, req, res);
  }

  /** Video in a VIP community post, for the people who can read that community. */
  @Public() @Get('posts/:id/stream') @AppOnly() @RateLimit(600, 60)
  async postStream(@Param('id') id: string, @OptionalAuth() a: AuthContext | undefined, @Req() req: Request, @Res() res: Response) {
    if (!isPlayerRequest(req.headers)) throw forbidden('PROTECTED_VIDEO');
    const { key } = await this.creator.postVideo(id, a?.user.id);
    return this.pipeVideo(key, req, res);
  }

  private pipeVideo(key: string, req: Request, res: Response) {
    return pipeVideo(this.storage, key, req, res);
  }


  @Post('creator/courses/:id/published') @HttpCode(200) @RequirePermission('course.manage')
  publish(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(publishedBody) b: z.infer<typeof publishedBody>) {
    return this.creator.setCoursePublished(id, a.user.id, b.published);
  }

  // Communities ------------------------------------------------------------

  @Public() @Get('communities')
  communities() {
    return this.creator.publicCommunities();
  }

  @Public() @Get('communities/:slug')
  community(@Param('slug') slug: string, @OptionalAuth() a?: AuthContext) {
    return this.creator.community(slug, a?.user.id);
  }

  @Get('my/communities')
  mine(@Auth() a: AuthContext) {
    return this.creator.myCommunities(a.user.id);
  }

  @Post('communities') @RequirePermission('community.manage')
  createCommunity(@Auth() a: AuthContext, @ZBody(communityBody) b: z.infer<typeof communityBody>) {
    // Only the founder ties a community to a plan, which makes every new subscriber a member.
    return this.creator.createCommunity(a.user.id, a.roles.includes('founder') ? b : { ...b, grantPlanKey: null }, a.user.locale);
  }

  @Post('communities/:slug/join')
  join(@Auth() a: AuthContext, @Param('slug') slug: string) {
    return this.creator.join(slug, a.user.id);
  }

  @Post('communities/:slug/posts') @RequirePro()
  post(@Auth() a: AuthContext, @Param('slug') slug: string, @ZBody(postBody) b: z.infer<typeof postBody>) {
    return this.creator.post(slug, a.user.id, b);
  }

  @Post('posts/:id/comments') @RequirePro()
  comment(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(commentBody) b: z.infer<typeof commentBody>) {
    return this.creator.comment(id, a.user.id, b.body);
  }

  @Post('posts/:id/hide') @HttpCode(200)
  hide(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.creator.hidePost(id, a.user.id);
  }

  @Get('communities/:id/members')
  members(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.creator.communityMembers(id, a.user.id);
  }

  @Patch('communities/:id/members/:userId')
  moderate(@Auth() a: AuthContext, @Param('id') id: string, @Param('userId') userId: string, @ZBody(memberModerationBody) b: z.infer<typeof memberModerationBody>) {
    return this.creator.moderateMember(id, a.user.id, userId, b);
  }
}
