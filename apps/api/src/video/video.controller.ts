import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { pageQuery, videoBody, videoCommentBody, videoCommentPinBody, videoUpdateBody } from '@faith/validators';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Auth, AuthContext, OptionalAuth, Public, RequirePermission, RequirePro, mayWork } from '../auth/context';
import { AppOnly } from '../auth/app-only';
import { StorageService } from '../core/adapters';
import { forbidden } from '../core/errors';
import { RateLimit } from '../core/rate-limit';
import { isPlayerRequest, pipeVideo } from '../core/video-stream';
import { QEnum, QText, ZBody, ZQuery } from '../core/zod';
import { VideoCommentsService } from './comments.service';
import { VideoService } from './video.service';

/** Moderators watch what people report, paid or not. */
const staff = (a?: AuthContext) => !!a?.permissions.has('admin.marketplace.moderate');
const maySell = (a: AuthContext) => a.permissions.has('product.manage');
const moderateBody = z.object({ status: z.enum(['VISIBLE', 'HIDDEN', 'REMOVED']) });

@ApiTags('video')
@Controller()
export class VideoController {
  constructor(private readonly videos: VideoService, private readonly comments: VideoCommentsService, private readonly storage: StorageService) {}

  /** `free=1` leaves out videos that are sold, as the phone apps must. */
  @Public() @Get('videos')
  feed(@ZQuery(pageQuery) p: z.infer<typeof pageQuery>, @QText('q', 80) q?: string, @QText('free', 1) free?: string) {
    return this.videos.feed(p.page, p.pageSize, q, free === '1');
  }

  @Get('me/videos')
  mine(@Auth() a: AuthContext) {
    return this.videos.mine(a.user.id);
  }

  @Post('videos') @AppOnly() @RateLimit(20, 86_400)
  create(@Auth() a: AuthContext, @ZBody(videoBody) b: z.infer<typeof videoBody>) {
    // An organization's video rests on the person's role there, which the service checks.
    if (!b.orgId && !mayWork(a)) throw forbidden('PLAN_UPGRADE_REQUIRED');
    return this.videos.create(a.user.id, b, maySell(a));
  }

  @Public() @Get('videos/:id')
  get(@Param('id') id: string, @OptionalAuth() a?: AuthContext) {
    return this.videos.get(id, a?.user.id, staff(a));
  }

  /** In slices, to the browser's own player only, like lesson video. */
  @Public() @Get('videos/:id/stream') @AppOnly() @RateLimit(600, 60)
  async stream(@Param('id') id: string, @OptionalAuth() a: AuthContext | undefined, @Req() req: Request, @Res() res: Response) {
    if (!isPlayerRequest(req.headers)) throw forbidden('PROTECTED_VIDEO');
    const key = await this.videos.streamKey(id, a?.user.id, staff(a));
    return pipeVideo(this.storage, key, req, res, 'VIDEO_NOT_FOUND');
  }

  @Public() @Post('videos/:id/view') @HttpCode(200) @RateLimit(120, 3600)
  view(@Param('id') id: string, @OptionalAuth() a: AuthContext | undefined, @Req() req: Request) {
    return this.videos.view(id, a?.user.id ?? `ip:${req.ip ?? 'unknown'}`);
  }

  // --- Comments ------------------------------------------------------------------------------

  /** A page of comments, or with `parent` a page of that comment's replies. */
  @Public() @Get('videos/:id/comments')
  commentList(@Param('id') id: string, @OptionalAuth() a: AuthContext | undefined, @QText('cursor', 40) cursor?: string, @QText('parent', 40) parent?: string) {
    return this.comments.list(id, a, { cursor, parent });
  }

  @Post('videos/:id/comments') @RequirePro() @RateLimit(120, 600)
  comment(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(videoCommentBody) b: z.infer<typeof videoCommentBody>) {
    return this.comments.create(id, a, b);
  }

  @Delete('videos/:id/comments/:commentId')
  uncomment(@Auth() a: AuthContext, @Param('id') id: string, @Param('commentId') commentId: string) {
    return this.comments.remove(id, commentId, a);
  }

  @Post('videos/:id/comments/:commentId/pin') @HttpCode(200)
  pin(@Auth() a: AuthContext, @Param('id') id: string, @Param('commentId') commentId: string, @ZBody(videoCommentPinBody) b: z.infer<typeof videoCommentPinBody>) {
    return this.comments.pin(id, commentId, a, b.pinned);
  }

  @Patch('videos/:id')
  update(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(videoUpdateBody) b: z.infer<typeof videoUpdateBody>) {
    return this.videos.update(id, a.user.id, b, maySell(a));
  }

  @Delete('videos/:id')
  remove(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.videos.remove(id, a.user.id);
  }

  @Get('admin/videos') @RequirePermission('admin.access', 'admin.marketplace.moderate')
  adminList(@QEnum('status', ['VISIBLE', 'HIDDEN', 'REMOVED']) status?: string) {
    return this.videos.adminList(status);
  }

  @Patch('admin/videos/:id') @RequirePermission('admin.access', 'admin.marketplace.moderate')
  moderate(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(moderateBody) b: z.infer<typeof moderateBody>) {
    return this.videos.moderate(id, a.user.id, b.status);
  }
}
