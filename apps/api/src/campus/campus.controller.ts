import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  domainBody, entryBody, entryDecisionBody, joinCodeBody, memberUpdateBody, organizationBody, orgBrandBody, orgMemberBody, orgPostBody,
  pageQuery, studentsBody,
} from '@faith/validators';
import type { Response } from 'express';
import { z } from 'zod';
import { Auth, AuthContext, OptionalAuth, Public, RequirePermission } from '../auth/context';
import { asciiFilename, StorageService } from '../core/adapters';
import { notFound } from '../core/errors';
import { RateLimit } from '../core/rate-limit';
import { QText, ZBody, ZQuery } from '../core/zod';
import { CampusService } from './campus.service';
import { sendStream } from '../core/send-stream';

const imageBody = z.object({ uploadId: z.string().min(1).max(40).nullable() });

@ApiTags('campus')
@Controller()
export class CampusController {
  constructor(private readonly campus: CampusService, private readonly storage: StorageService) {}

  // --- Organizations: register, brand, domain -----------------------------------------------------

  @Post('orgs') @RateLimit(10, 3600)
  create(@Auth() a: AuthContext, @ZBody(organizationBody) b: z.infer<typeof organizationBody>) {
    return this.campus.create(a.user.id, b);
  }

  @Get('orgs/mine')
  mine(@Auth() a: AuthContext) {
    return this.campus.mine(a.user.id);
  }

  @Get('orgs/:id/manage')
  manage(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.campus.manage(id, a.user.id);
  }

  @Patch('orgs/:id')
  update(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(orgBrandBody) b: z.infer<typeof orgBrandBody>) {
    return this.campus.update(id, a.user.id, b);
  }

  @Put('orgs/:id/logo')
  logo(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(imageBody) b: z.infer<typeof imageBody>) {
    return this.campus.setImage(id, a.user.id, 'logo', b.uploadId);
  }

  @Put('orgs/:id/cover')
  cover(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(imageBody) b: z.infer<typeof imageBody>) {
    return this.campus.setImage(id, a.user.id, 'cover', b.uploadId);
  }

  @Put('orgs/:id/domain')
  setDomain(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(domainBody) b: z.infer<typeof domainBody>) {
    return this.campus.setDomain(id, a.user.id, b.domain);
  }

  @Post('orgs/:id/domain/check') @HttpCode(200) @RateLimit(20, 3600)
  checkDomain(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.campus.checkDomain(id, a.user.id);
  }

  @Post('orgs/:id/join-code') @HttpCode(200)
  rotateJoinCode(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: { off?: boolean }) {
    return this.campus.rotateJoinCode(id, a.user.id, b?.off === true);
  }

  // --- People --------------------------------------------------------------------------------------

  @Get('orgs/:id/members')
  members(@Auth() a: AuthContext, @Param('id') id: string, @QText('role', 20) role?: string, @QText('q', 80) q?: string) {
    return this.campus.members(id, a.user.id, role, q);
  }

  @Post('orgs/:id/members') @HttpCode(200)
  addMember(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(orgMemberBody) b: z.infer<typeof orgMemberBody>) {
    return this.campus.addMember(id, a.user.id, b);
  }

  @Patch('orgs/:id/members/:userId')
  updateMember(@Auth() a: AuthContext, @Param('id') id: string, @Param('userId') userId: string, @ZBody(memberUpdateBody) b: z.infer<typeof memberUpdateBody>) {
    return this.campus.updateMember(id, a.user.id, userId, b);
  }

  @Delete('orgs/:id/members/:userId')
  removeMember(@Auth() a: AuthContext, @Param('id') id: string, @Param('userId') userId: string) {
    return this.campus.removeMember(id, a.user.id, userId);
  }

  /** Bulk student logins. The passwords appear in this answer only. */
  @Post('orgs/:id/students') @HttpCode(200) @RequirePermission('org.manage') @RateLimit(20, 3600)
  students(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(studentsBody) b: z.infer<typeof studentsBody>) {
    return this.campus.createStudents(id, a.user.id, b.students);
  }

  @Post('orgs/:id/members/:userId/reset-password') @HttpCode(200) @RequirePermission('org.manage') @RateLimit(60, 3600)
  resetPassword(@Auth() a: AuthContext, @Param('id') id: string, @Param('userId') userId: string) {
    return this.campus.resetStudentPassword(id, a.user.id, userId);
  }

  @Post('orgs/join') @HttpCode(200) @RateLimit(10, 600)
  join(@Auth() a: AuthContext, @ZBody(joinCodeBody) b: z.infer<typeof joinCodeBody>) {
    return this.campus.join(a.user.id, b.code);
  }

  @Post('orgs/:id/leave') @HttpCode(200)
  leave(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.campus.leave(id, a.user.id);
  }

  @Get('campus/home')
  home(@Auth() a: AuthContext) {
    return this.campus.home(a.user.id);
  }

  // --- News, events, competitions: the organization's side ---------------------------------------------

  @Get('orgs/:id/posts')
  orgPosts(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.campus.orgPosts(id, a.user.id);
  }

  @Post('orgs/:id/posts')
  createPost(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(orgPostBody) b: z.infer<typeof orgPostBody>) {
    return this.campus.createPost(id, a.user.id, b);
  }

  @Put('org-posts/:id')
  updatePost(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(orgPostBody) b: z.infer<typeof orgPostBody>) {
    return this.campus.updatePost(id, a.user.id, b);
  }

  @Delete('org-posts/:id')
  deletePost(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.campus.deletePost(id, a.user.id);
  }

  @Get('org-posts/:id/entries')
  entries(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.campus.entries(id, a.user.id);
  }

  @Get('org-posts/:id/entries.csv')
  async entriesCsv(@Auth() a: AuthContext, @Param('id') id: string, @Res() res: Response) {
    const { filename, body } = await this.campus.entriesCsv(id, a.user.id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${asciiFilename(filename)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(body);
  }

  @Patch('org-entries/:id')
  decideEntry(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(entryDecisionBody) b: z.infer<typeof entryDecisionBody>) {
    return this.campus.decideEntry(id, a.user.id, b);
  }

  @Get('org-entries/:id/file')
  async entryFile(@Auth() a: AuthContext, @Param('id') id: string, @Res() res: Response) {
    const f = await this.campus.entryFile(id, a.user.id);
    let stream: NodeJS.ReadableStream;
    try {
      stream = await this.storage.store.open(f.key);
    } catch {
      throw notFound();
    }
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${asciiFilename(f.filename)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    sendStream(stream, res);
  }

  @Post('org-posts/:id/results') @HttpCode(200)
  results(@Auth() a: AuthContext, @Param('id') id: string, @Body() b: { publish?: boolean }) {
    return this.campus.publishResults(id, a.user.id, b?.publish !== false);
  }

  // --- Public ------------------------------------------------------------------------------------------

  @Public() @Get('directory')
  directory(@QText('type', 20) type?: string, @QText('q', 80) q?: string) {
    return this.campus.directory(type, q);
  }

  @Public() @Get('directory/:slug')
  publicOrg(@OptionalAuth() a: AuthContext | undefined, @Param('slug') slug: string) {
    return this.campus.publicOrg(slug, a?.user.id);
  }

  @Public() @Get('directory/:slug/catalog')
  catalog(@Param('slug') slug: string) {
    return this.campus.catalog(slug);
  }

  @Public() @Get('news')
  news(@ZQuery(pageQuery) p: z.infer<typeof pageQuery>, @QText('kind', 20) kind?: string, @QText('org', 100) org?: string, @QText('upcoming', 2) upcoming?: string) {
    return this.campus.news({ kind, org, page: p.page, upcoming: upcoming === '1' });
  }

  @Public() @Get('news/:slug')
  newsPost(@OptionalAuth() a: AuthContext | undefined, @Param('slug') slug: string) {
    return this.campus.newsPost(slug, a?.user.id);
  }

  @Post('news/:slug/entries') @HttpCode(200) @RateLimit(20, 600)
  apply(@Auth() a: AuthContext, @Param('slug') slug: string, @ZBody(entryBody) b: z.infer<typeof entryBody>) {
    return this.campus.apply(slug, a.user.id, b);
  }

  @Delete('news/:slug/entries/mine')
  withdraw(@Auth() a: AuthContext, @Param('slug') slug: string) {
    return this.campus.withdraw(slug, a.user.id);
  }

  @Get('me/entries')
  myEntries(@Auth() a: AuthContext) {
    return this.campus.myEntries(a.user.id);
  }
}
