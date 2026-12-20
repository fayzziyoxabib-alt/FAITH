-- Indexes for relations the API filters and joins by, found by listing foreign keys without one.
-- CreateIndex
CREATE INDEX "VerificationRequest_orgId_idx" ON "VerificationRequest"("orgId");
-- CreateIndex
CREATE INDEX "Subscription_planId_idx" ON "Subscription"("planId");
-- CreateIndex
CREATE INDEX "Store_orgId_idx" ON "Store"("orgId");
-- CreateIndex
CREATE INDEX "ProductAsset_versionId_idx" ON "ProductAsset"("versionId");
-- CreateIndex
CREATE INDEX "CartItem_variantId_idx" ON "CartItem"("variantId");
-- CreateIndex
CREATE INDEX "OrderItem_variantId_idx" ON "OrderItem"("variantId");
-- CreateIndex
CREATE INDEX "Payment_subscriptionId_idx" ON "Payment"("subscriptionId");
-- CreateIndex
CREATE INDEX "Payment_campaignId_idx" ON "Payment"("campaignId");
-- CreateIndex
CREATE INDEX "Payment_adId_idx" ON "Payment"("adId");
-- CreateIndex
CREATE INDEX "Refund_requestedById_idx" ON "Refund"("requestedById");
-- CreateIndex
CREATE INDEX "CustomerReview_userId_idx" ON "CustomerReview"("userId");
-- CreateIndex
CREATE INDEX "Wishlist_productId_idx" ON "Wishlist"("productId");
-- CreateIndex
CREATE INDEX "RevenueShare_participantId_idx" ON "RevenueShare"("participantId");
-- CreateIndex
CREATE INDEX "AffiliateLink_productId_idx" ON "AffiliateLink"("productId");
-- CreateIndex
CREATE INDEX "ReferralConversion_linkId_idx" ON "ReferralConversion"("linkId");
-- CreateIndex
CREATE INDEX "CampaignAsset_campaignId_idx" ON "CampaignAsset"("campaignId");
-- CreateIndex
CREATE INDEX "CampaignApplication_creatorId_idx" ON "CampaignApplication"("creatorId");
-- CreateIndex
CREATE INDEX "RewardAppeal_submissionId_idx" ON "RewardAppeal"("submissionId");
-- CreateIndex
CREATE INDEX "Job_postedById_idx" ON "Job"("postedById");
-- CreateIndex
CREATE INDEX "Project_serviceId_idx" ON "Project"("serviceId");
-- CreateIndex
CREATE INDEX "Dispute_orderId_idx" ON "Dispute"("orderId");
-- CreateIndex
CREATE INDEX "Dispute_projectId_idx" ON "Dispute"("projectId");
-- CreateIndex
CREATE INDEX "LessonProgress_lessonId_idx" ON "LessonProgress"("lessonId");
-- CreateIndex
CREATE INDEX "Community_ownerId_idx" ON "Community"("ownerId");
-- CreateIndex
CREATE INDEX "Post_authorId_idx" ON "Post"("authorId");
-- CreateIndex
CREATE INDEX "Post_channelId_idx" ON "Post"("channelId");
-- CreateIndex
CREATE INDEX "Advertisement_createdById_idx" ON "Advertisement"("createdById");
-- CreateIndex
CREATE INDEX "SupportTicket_userId_idx" ON "SupportTicket"("userId");
