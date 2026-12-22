import type { Tx } from './prisma.service';

/**
 * Takes down what people sell, offer or build when their accounts go: products and the store,
 * jobs, services, apps, ads, and their API keys and webhooks. Orders already paid, refunds and
 * the ledger stay as they are.
 */
export async function closeSales(tx: Tx, ownerIds: string[]) {
  const owner = { in: ownerIds };
  const stores = (await tx.store.findMany({ where: { ownerId: owner }, select: { id: true } })).map((s) => s.id);
  await tx.product.updateMany({ where: { storeId: { in: stores }, status: { in: ['PUBLISHED', 'IN_REVIEW'] } }, data: { status: 'ARCHIVED' } });
  await tx.store.updateMany({ where: { id: { in: stores } }, data: { status: 'SUSPENDED' } });
  await tx.job.updateMany({ where: { postedById: owner, status: { in: ['OPEN', 'PENDING_REVIEW'] } }, data: { status: 'CLOSED' } });
  await tx.serviceListing.updateMany({ where: { freelancerId: owner, status: 'PUBLISHED' }, data: { status: 'PAUSED' } });
  await tx.appListing.updateMany({ where: { developerId: owner, status: { in: ['PUBLISHED', 'IN_REVIEW'] } }, data: { status: 'SUSPENDED' } });
  await tx.advertisement.updateMany({ where: { createdById: owner, status: { in: ['ACTIVE', 'PENDING_REVIEW', 'PAUSED'] } }, data: { status: 'ENDED' } });
  await tx.developerCredential.updateMany({ where: { ownerId: owner, revokedAt: null }, data: { revokedAt: new Date() } });
  await tx.webhookEndpoint.updateMany({ where: { ownerId: owner }, data: { active: false } });
}
