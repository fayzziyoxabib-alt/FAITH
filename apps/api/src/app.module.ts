import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AdminController, LabController } from './admin/admin.controller';
import { ExportController } from './admin/export.controller';
import { AdminPaymentsController } from './admin/payments.controller';
import { StaffController } from './admin/staff.controller';
import { StaffService } from './admin/staff.service';
import { AdminService } from './admin/admin.service';
import { RemovalService } from './admin/removal.service';
import { AiService } from './ai/ai.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { OriginGuard, PermissionGuard, SessionGuard } from './auth/context';
import { EntitlementsService } from './auth/entitlements.service';
import { ProtectionController, ProtectionService } from './auth/protection';
import { BillingController } from './billing/billing.controller';
import { BillingService } from './billing/billing.service';
import { CampusController } from './campus/campus.controller';
import { CampusService } from './campus/campus.service';
import { CatalogService } from './commerce/catalog.service';
import { DirectPayController } from './commerce/direct-pay.controller';
import { DirectPayService } from './commerce/direct-pay.service';
import { BuyerController, MarketplaceController, SellerController } from './commerce/commerce.controller';
import { OrdersService } from './commerce/orders.service';
import { SellerService } from './commerce/seller.service';
import { UploadsController } from './commerce/uploads.controller';
import { EmailService, StorageService } from './core/adapters';
import { BackupService } from './core/backup.service';
import { DrmService } from './core/drm.service';
import { MediaService } from './core/media.service';
import { BackupController } from './admin/backup.controller';
import { AllExceptionsFilter } from './core/errors';
import { AuditService, EventsService, FlagsService, SettingsService } from './core/platform.services';
import { PrismaService } from './core/prisma.service';
import { RateLimitGuard } from './core/rate-limit';
import { CreatorController } from './creator/creator.controller';
import { CreatorService } from './creator/creator.service';
import { LearningController } from './creator/learning.controller';
import { LearningService } from './creator/learning.service';
import { DeveloperService } from './developer/developer.service';
import { ApiKeyGuard, PublicApiController } from './developer/public-api';
import { LedgerService } from './finance/ledger.service';
import { PayoutsService } from './finance/payouts.service';
import { RatesController } from './finance/rates.controller';
import { HealthController } from './health.controller';
import { LiveAccess } from './live/access';
import { ChatService } from './live/chat.service';
import { MeetingsController, SpacesController, StreamsController } from './live/live.controller';
import { MeetingsService } from './live/meetings.service';
import { StreamsService } from './live/streams.service';
import { RealtimeGateway } from './realtime/gateway';
import { RealtimeHub } from './realtime/hub';
import { RealtimeController } from './realtime/realtime.controller';
import { IdentityController } from './identity/identity.controller';
import { AppOnlyGuard } from './auth/app-only';
import { AccountsController } from './campus/accounts.controller';
import { AccountsService } from './campus/accounts.service';
import { CampusAccessController } from './campus/access.controller';
import { CampusAccessService } from './campus/access.service';
import { RecordingsController } from './live/recordings.controller';
import { RecordingsService } from './live/recordings.service';
import { BadgesService } from './identity/badges';
import { IdentityService } from './identity/identity.service';
import { AdminVerificationController, VerificationController } from './identity/verification.controller';
import { VerificationService } from './identity/verification.service';
import { PaymentsController } from './payments/payments.controller';
import { PaymentsService } from './payments/payments.service';
import {
  AiController, AutomationController, CommunicationController, DeveloperController, GrowthController,
} from './platform/platform.controllers';
import { CommunicationService, GrowthService, InsightService } from './platform/platform.service';
import { RewardsController } from './rewards/rewards.controller';
import { RewardsService } from './rewards/rewards.service';
import { SafetyController } from './safety/safety.controller';
import { SafetyService } from './safety/safety.service';
import { AdminSupportController, SupportController } from './support/support.controller';
import { SupportService } from './support/support.service';
import { VideoCommentsService } from './video/comments.service';
import { VideoController } from './video/video.controller';
import { VideoService } from './video/video.service';
import { WorkController } from './work/work.controller';
import { WorkService } from './work/work.service';

const shared = [
  PrismaService, AuditService, EventsService, SettingsService, FlagsService, EmailService, StorageService, BackupService,
  EntitlementsService, LedgerService, PaymentsService, PayoutsService, IdentityService, BadgesService, ProtectionService,
  DrmService, MediaService, RealtimeHub, LiveAccess, SafetyService,
];

/** Services every domain may depend on. Domains never reach into each other's internals. */
@Global()
@Module({ providers: shared, exports: shared })
export class CoreModule {}

@Module({
  controllers: [MarketplaceController, BuyerController, SellerController, UploadsController, DirectPayController],
  providers: [CatalogService, SellerService, OrdersService, DirectPayService],
  exports: [CatalogService, SellerService, OrdersService, DirectPayService],
})
export class CommerceModule {}

@Module({
  controllers: [RewardsController],
  providers: [RewardsService],
  exports: [RewardsService],
})
export class RewardsModule {}

@Module({ controllers: [WorkController], providers: [WorkService] })
export class WorkModule {}

/** Courses and communities, and what comes after a lesson: tests, watch time, the teacher's analytics. */
@Module({ controllers: [CreatorController, LearningController], providers: [CreatorService, LearningService] })
export class CreatorModule {}

/**
 * Universities and other organizations: registration with documents, brand and domain, people
 * (student logins, teachers), news, events and competitions with application forms.
 */
@Module({
  controllers: [CampusController, VerificationController, AdminVerificationController, CampusAccessController, AccountsController],
  providers: [CampusService, VerificationService, CampusAccessService, AccountsService],
})
export class CampusModule {}

/** Videos anyone can watch: uploads, the feed, members-only videos of an organization. */
@Module({ imports: [CommerceModule], controllers: [VideoController], providers: [VideoService, VideoCommentsService], exports: [VideoService] })
export class VideoModule {}

/** The support chat: the assistant first, then a person from the team. */
@Module({ controllers: [SupportController, AdminSupportController], providers: [SupportService] })
export class SupportModule {}

/** Live chat channels, voice rooms, meetings and broadcasts, and the socket that carries their events. */
@Module({
  controllers: [SpacesController, MeetingsController, StreamsController, RealtimeController, RecordingsController],
  providers: [ChatService, MeetingsService, StreamsService, RealtimeGateway, RecordingsService],
  exports: [MeetingsService],
})
export class LiveModule {}

@Module({
  controllers: [DeveloperController, PublicApiController],
  providers: [DeveloperService, ApiKeyGuard],
  exports: [DeveloperService],
})
export class DeveloperModule {}

@Module({
  imports: [CommerceModule],
  controllers: [AiController, AutomationController],
  providers: [AiService],
})
export class AiModule {}

@Module({
  imports: [LiveModule, VideoModule],
  controllers: [CommunicationController, GrowthController],
  providers: [CommunicationService, GrowthService, InsightService],
})
export class CommunicationModule {}

@Module({
  imports: [CommerceModule, RewardsModule, DeveloperModule],
  controllers: [AdminController, LabController, ExportController, BackupController, AdminPaymentsController, StaffController],
  providers: [AdminService, RemovalService, StaffService],
})
export class AdminModule {}

@Module({
  imports: [
    CoreModule, CommerceModule, RewardsModule, WorkModule, CreatorModule, DeveloperModule, AiModule,
    CommunicationModule, AdminModule, LiveModule, CampusModule, VideoModule, SupportModule,
  ],
  controllers: [HealthController, RatesController, AuthController, IdentityController, PaymentsController, BillingController, ProtectionController, SafetyController],
  providers: [
    AuthService, BillingService,
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_GUARD, useClass: AppOnlyGuard },
  ],
})
export class AppModule {}
