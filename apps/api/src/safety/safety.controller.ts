import { Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Auth, RequirePermission, type AuthContext } from '../auth/context';
import { RateLimit } from '../core/rate-limit';
import { ZBody } from '../core/zod';
import { REPORT_KINDS, REPORT_REASONS, SafetyService } from './safety.service';

const reportBody = z.object({
  kind: z.enum(REPORT_KINDS), targetId: z.string().min(1).max(64), reason: z.enum(REPORT_REASONS), note: z.string().trim().max(1000).optional(),
});
const decideBody = z.object({ remove: z.boolean() });

@ApiTags('safety')
@Controller()
export class SafetyController {
  constructor(private readonly safety: SafetyService) {}

  @Post('reports') @HttpCode(200) @RateLimit(30, 3600)
  report(@Auth() a: AuthContext, @ZBody(reportBody) b: z.infer<typeof reportBody>) {
    return this.safety.report(a.user.id, b);
  }

  @Get('blocks')
  blocks(@Auth() a: AuthContext) {
    return this.safety.blocks(a.user.id);
  }

  @Post('blocks/:userId') @HttpCode(200) @RateLimit(60, 3600)
  block(@Auth() a: AuthContext, @Param('userId') id: string) {
    return this.safety.block(a.user.id, id);
  }

  @Delete('blocks/:userId')
  unblock(@Auth() a: AuthContext, @Param('userId') id: string) {
    return this.safety.unblock(a.user.id, id);
  }

  @Get('admin/reports') @RequirePermission('admin.marketplace.moderate')
  open() {
    return this.safety.open();
  }

  @Post('admin/reports/:id/decide') @HttpCode(200) @RequirePermission('admin.marketplace.moderate')
  decide(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(decideBody) b: z.infer<typeof decideBody>) {
    return this.safety.decide(a, id, b.remove);
  }
}
