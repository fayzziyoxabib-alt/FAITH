import { Controller, Delete, Get, Param, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AppOnly } from '../auth/app-only';
import { Auth, AuthContext } from '../auth/context';
import { StorageService } from '../core/adapters';
import { forbidden } from '../core/errors';
import { RateLimit } from '../core/rate-limit';
import { isPlayerRequest, pipeVideo } from '../core/video-stream';
import { RecordingsService } from './recordings.service';

/** Finished broadcasts and lessons, behind a private link for 48 hours. */
@ApiTags('live')
@Controller('recordings')
export class RecordingsController {
  constructor(private readonly recordings: RecordingsService, private readonly storage: StorageService) {}

  @Get()
  list(@Auth() a: AuthContext) {
    return this.recordings.list(a.user.id);
  }

  @Get(':token') @RateLimit(60, 60)
  open(@Auth() a: AuthContext, @Param('token') token: string) {
    return this.recordings.open(token, a.user.id);
  }

  /** In slices, to the browser's own player only, like lesson video. */
  @Get(':token/stream') @AppOnly() @RateLimit(600, 60)
  async stream(@Param('token') token: string, @Req() req: Request, @Res() res: Response) {
    if (!isPlayerRequest(req.headers)) throw forbidden('PROTECTED_VIDEO');
    return pipeVideo(this.storage, await this.recordings.fileKey(token), req, res, 'RECORDING_NOT_FOUND');
  }

  @Delete(':id')
  remove(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.recordings.remove(id, a.user.id);
  }
}
