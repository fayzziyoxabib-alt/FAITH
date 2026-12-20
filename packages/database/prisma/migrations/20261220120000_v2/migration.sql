-- FAITH v2: application questions per kind of organization, online schools and solo teachers, the
-- joining fee with a private link to the admin app, recordings kept for 48 hours, paid videos.

-- CreateEnum
CREATE TYPE "RecordingStatus" AS ENUM ('RECORDING', 'READY', 'FAILED');

-- AlterEnum
ALTER TYPE "OrganizationType" ADD VALUE 'ONLINE_COURSE';
ALTER TYPE "OrganizationType" ADD VALUE 'SOLO_TEACHER';

-- AlterEnum
ALTER TYPE "PaymentPurpose" ADD VALUE 'CAMPUS_ACCESS';

-- AlterTable
ALTER TABLE "Organization" ADD COLUMN     "accessPaidAt" TIMESTAMP(3),
ADD COLUMN     "accessToken" TEXT,
ADD COLUMN     "details" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "loginsDueAt" TIMESTAMP(3),
ADD COLUMN     "loginsIssuedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "orgId" TEXT;

-- AlterTable
ALTER TABLE "Meeting" ADD COLUMN     "record" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "LiveStream" ADD COLUMN     "record" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Video" ADD COLUMN     "productId" TEXT;

-- CreateTable
CREATE TABLE "LiveRecording" (
    "id" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "orgId" TEXT,
    "meetingId" TEXT,
    "streamId" TEXT,
    "status" "RecordingStatus" NOT NULL DEFAULT 'RECORDING',
    "egressId" TEXT,
    "fileKey" TEXT NOT NULL,
    "sizeBytes" BIGINT,
    "durationSec" INTEGER,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "LiveRecording_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LiveRecording_token_key" ON "LiveRecording"("token");

-- CreateIndex
CREATE INDEX "LiveRecording_hostId_startedAt_idx" ON "LiveRecording"("hostId", "startedAt");

-- CreateIndex
CREATE INDEX "LiveRecording_orgId_startedAt_idx" ON "LiveRecording"("orgId", "startedAt");

-- CreateIndex
CREATE INDEX "LiveRecording_status_expiresAt_idx" ON "LiveRecording"("status", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Organization_accessToken_key" ON "Organization"("accessToken");

-- CreateIndex
CREATE INDEX "Payment_orgId_idx" ON "Payment"("orgId");

-- CreateIndex
CREATE UNIQUE INDEX "Video_productId_key" ON "Video"("productId");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveRecording" ADD CONSTRAINT "LiveRecording_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveRecording" ADD CONSTRAINT "LiveRecording_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveRecording" ADD CONSTRAINT "LiveRecording_meetingId_fkey" FOREIGN KEY ("meetingId") REFERENCES "Meeting"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveRecording" ADD CONSTRAINT "LiveRecording_streamId_fkey" FOREIGN KEY ("streamId") REFERENCES "LiveStream"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Video" ADD CONSTRAINT "Video_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Campuses that were already running keep running: the joining fee is for those who come from now on.
UPDATE "Organization" SET "accessPaidAt" = COALESCE("verifiedAt", CURRENT_TIMESTAMP), "loginsIssuedAt" = COALESCE("verifiedAt", CURRENT_TIMESTAMP)
WHERE "status" = 'VERIFIED';

-- The verified mark belongs to people who sell, teach, create or work. Buyers no longer carry one.
DELETE FROM "VerifiedBadge" WHERE "kind" = 'customer';
UPDATE "Subscription" SET "badgeKind" = NULL WHERE "badgeKind" = 'customer';
