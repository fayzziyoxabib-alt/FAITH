import { Controller, Get, HttpCode, Param, Post, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { moderationBody, verificationBody } from '@faith/validators';
import type { Response } from 'express';
import type { z } from 'zod';
import { Auth, AuthContext, RequirePermission, RequireRecentAuth } from '../auth/context';
import { asciiFilename, StorageService } from '../core/adapters';
import { notFound } from '../core/errors';
import { RateLimit } from '../core/rate-limit';
import { QEnum, ZBody } from '../core/zod';
import { VerificationService } from './verification.service';
import { sendStream } from '../core/send-stream';

/** Sends a private document as a download the browser cannot run: never inline HTML, never sniffed. */
async function sendDocument(storage: StorageService, res: Response, f: { key: string; mime: string; name: string }) {
  let stream: NodeJS.ReadableStream;
  try {
    stream = await storage.store.open(f.key);
  } catch {
    throw notFound('DOCUMENT_NOT_FOUND');
  }
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `inline; filename="${asciiFilename(f.name)}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  sendStream(stream, res);
}

/** A person or an organization sends documents; they see their own requests and files. */
@ApiTags('verification')
@Controller('verifications')
export class VerificationController {
  constructor(private readonly verification: VerificationService, private readonly storage: StorageService) {}

  @Get()
  mine(@Auth() a: AuthContext) {
    return this.verification.mine(a.user.id);
  }

  @Post() @RateLimit(10, 3600)
  submit(@Auth() a: AuthContext, @ZBody(verificationBody) b: z.infer<typeof verificationBody>) {
    return this.verification.submit(a.user.id, b);
  }

  @Get('documents/:id/file')
  async file(@Auth() a: AuthContext, @Param('id') id: string, @Res() res: Response) {
    const f = await this.verification.documentFile(id, a.user.id, a.permissions.has('admin.verification.review'));
    await sendDocument(this.storage, res, f);
  }
}

/** Reviewers see every check and file, and decide. Approving an organization makes it a campus when it teaches. */
@ApiTags('admin')
@Controller('admin/verifications')
@RequirePermission('admin.access', 'admin.verification.review')
export class AdminVerificationController {
  constructor(private readonly verification: VerificationService) {}

  @Get()
  queue(@QEnum('status', ['PENDING', 'APPROVED', 'REJECTED']) status?: 'PENDING' | 'APPROVED' | 'REJECTED') {
    return this.verification.queue(status);
  }

  @Post(':id/decide') @HttpCode(200) @RequireRecentAuth(720)
  decide(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(moderationBody) b: z.infer<typeof moderationBody>) {
    return this.verification.decide(a.user.id, id, b.approve, b.note);
  }
}
