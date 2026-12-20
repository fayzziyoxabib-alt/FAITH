import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { accountIssueBody } from '@faith/validators';
import type { z } from 'zod';
import { Auth, AuthContext, RequirePermission, RequireRecentAuth } from '../auth/context';
import { RateLimit } from '../core/rate-limit';
import { ZBody } from '../core/zod';
import { AccountsService } from './accounts.service';

/** The founder alone makes logins for other people, and only after a recent sign-in. */
@ApiTags('admin')
@Controller('admin/accounts')
@RequirePermission('admin.access', 'admin.accounts.issue')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get()
  list() {
    return this.accounts.list();
  }

  @Post() @HttpCode(200) @RequireRecentAuth(120) @RateLimit(60, 3600)
  issue(@Auth() a: AuthContext, @ZBody(accountIssueBody) b: z.infer<typeof accountIssueBody>) {
    return this.accounts.issue(a.user.id, b);
  }

  @Post(':id/reset-password') @HttpCode(200) @RequireRecentAuth(120) @RateLimit(60, 3600)
  reset(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.accounts.resetPassword(a.user.id, id);
  }
}
