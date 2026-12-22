import { Controller, Get, HttpCode, Param, Post, Put, Query, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { FOUNDER_ROLE } from '@faith/config';
import { cryptoWalletBody, receiptDecisionBody, transferAccountBody } from '@faith/validators';
import type { Response } from 'express';
import type { z } from 'zod';
import { Auth, AuthContext, RequirePermission, RequireRecentAuth } from '../auth/context';
import { DirectPayService } from '../commerce/direct-pay.service';
import { StorageService } from '../core/adapters';
import { forbidden, notFound } from '../core/errors';
import { ZBody } from '../core/zod';
import { sendStream } from '../core/send-stream';

/**
 * Transfers to FAITH's own card and crypto wallet: the card and the wallet themselves (set by a
 * founder) and the queue of receipts FAITH's staff confirm. Confirming one settles the payment: Pro turns on, the course opens, and
 * the seller's share lands in their balance, ready to withdraw.
 */
@ApiTags('admin')
@Controller('admin/payments')
@RequirePermission('admin.access')
export class AdminPaymentsController {
  constructor(private readonly direct: DirectPayService, private readonly storage: StorageService) {}

  @Get('transfer-account') @RequirePermission('admin.payments.confirm')
  account() {
    return this.direct.transferAccount();
  }

  /** Where every payment to FAITH goes: only the founder may change it, after a fresh sign-in. */
  @Put('transfer-account') @RequireRecentAuth()
  save(@Auth() a: AuthContext, @ZBody(transferAccountBody) b: z.infer<typeof transferAccountBody>) {
    if (!a.roles.includes(FOUNDER_ROLE)) throw forbidden('FOUNDER_REQUIRED');
    return this.direct.saveTransferAccount(a.user.id, b);
  }

  @Get('crypto-wallet') @RequirePermission('admin.payments.confirm')
  wallet() {
    return this.direct.cryptoWallet();
  }

  /** FAITH's TON wallet takes payments too, so it is guarded like the card. */
  @Put('crypto-wallet') @RequireRecentAuth()
  saveWallet(@Auth() a: AuthContext, @ZBody(cryptoWalletBody) b: z.infer<typeof cryptoWalletBody>) {
    if (!a.roles.includes(FOUNDER_ROLE)) throw forbidden('FOUNDER_REQUIRED');
    return this.direct.saveCryptoWallet(a.user.id, b);
  }

  @Get('receipts') @RequirePermission('admin.payments.confirm')
  receipts(@Query('status') status?: string) {
    const s = status === 'SUBMITTED' || status === 'APPROVED' || status === 'REJECTED' ? status : undefined;
    return this.direct.platformReceipts(s);
  }

  @Post('receipts/:id/decide') @HttpCode(200) @RequirePermission('admin.payments.confirm') @RequireRecentAuth(720)
  decide(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(receiptDecisionBody) b: z.infer<typeof receiptDecisionBody>) {
    return this.direct.decide(id, a.user.id, b.approve, b.reason, true);
  }

  @Get('receipts/:id/file') @RequirePermission('admin.payments.confirm')
  async file(@Param('id') id: string, @Res() res: Response) {
    const { key, mime } = await this.direct.platformReceiptFile(id);
    let stream: NodeJS.ReadableStream;
    try {
      stream = await this.storage.store.open(key);
    } catch {
      throw notFound('RECEIPT_NOT_FOUND');
    }
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    sendStream(stream, res);
  }
}
