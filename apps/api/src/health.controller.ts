import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { appOnlyState } from './auth/app-only';
import { Public } from './auth/context';
import { env } from './core/env';
import { MediaService } from './core/media.service';
import { SettingsService } from './core/platform.services';
import { PrismaService } from './core/prisma.service';
import { PaymentsService } from './payments/payments.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService, private readonly payments: PaymentsService, private readonly media: MediaService, private readonly settings: SettingsService) {}

  /** What the interface needs to label honestly: demo data, simulated money, the AI adapter. */
  @Public() @Get('meta')
  async meta() {
    const [demo, appOnly] = await Promise.all([
      this.prisma.db.platformSetting.findUnique({ where: { key: 'platform.demoData' } }), appOnlyState(this.settings),
    ]);
    return {
      /** Which features only the FAITH apps may use now, so pages can say so instead of failing. */
      appOnly,
      demoData: demo?.value === true,
      mockPayments: this.payments.active().name === 'mock',
      publicDemo: env.PUBLIC_DEMO,
      aiLive: !!env.ANTHROPIC_API_KEY,
    };
  }

  @Public() @Get()
  async check() {
    await this.prisma.db.$queryRaw`SELECT 1`;
    return {
      status: 'ok',
      database: 'up',
      adapters: {
        payments: this.payments.status(),
        storage: env.STORAGE_DRIVER,
        email: env.EMAIL_DRIVER,
        ai: env.ANTHROPIC_API_KEY ? 'anthropic' : 'demo',
        queue: env.REDIS_URL ? 'bullmq' : 'postgres-polling',
        // Calls, voice rooms and broadcasts: `livekit` once LIVEKIT_* keys are set, else `none`.
        media: env.MEDIA_PROVIDER,
        // Whether the media server takes those keys (checked in the background): ok, rejected, unreachable.
        mediaServer: this.media.check(),
      },
    };
  }
}
