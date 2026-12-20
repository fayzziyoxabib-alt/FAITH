import { Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { campusCheckoutBody, campusPricesBody } from '@faith/validators';
import type { z } from 'zod';
import { Auth, AuthContext, Public, RequirePermission } from '../auth/context';
import { RateLimit } from '../core/rate-limit';
import { ZBody } from '../core/zod';
import { CampusAccessService } from './access.service';

/** A campus's way into FAITH after its documents are approved: fee, private link, logins. */
@ApiTags('campus')
@Controller()
export class CampusAccessController {
  constructor(private readonly access: CampusAccessService) {}

  @Get('orgs/:id/access')
  state(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.access.state(id, a.user.id);
  }

  @Post('orgs/:id/access/checkout') @HttpCode(200) @RateLimit(20, 3600)
  checkout(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(campusCheckoutBody) b: z.infer<typeof campusCheckoutBody>) {
    return this.access.checkout(id, a.user.id, b.idempotencyKey);
  }

  @Public() @Get('access/:token') @RateLimit(60, 60)
  link(@Param('token') token: string) {
    return this.access.link(token);
  }

  @Get('admin/campuses') @RequirePermission('admin.access', 'admin.accounts.issue')
  queue() {
    return this.access.queue();
  }

  @Put('admin/campuses/prices') @RequirePermission('admin.access', 'admin.accounts.issue')
  prices(@Auth() a: AuthContext, @ZBody(campusPricesBody) b: z.infer<typeof campusPricesBody>) {
    return this.access.setPrices(a.user.id, b);
  }

  @Post('admin/campuses/:id/grant') @HttpCode(200) @RequirePermission('admin.access', 'admin.accounts.issue')
  grant(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.access.grant(a.user.id, id);
  }
}
