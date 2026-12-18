import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { poolTarget } from './tls';

export * from './generated/prisma/client';
export { poolTarget, SUPABASE_ROOT_CA } from './tls';

/**
 * One connection pool per process. Without limits a database that stops answering would hold
 * every request open forever; with them a request fails after a few seconds and the next one
 * gets a fresh connection. DATABASE_POOL_MAX stays well under the free Postgres' connection cap;
 * Supabase's session pooler allows 15 clients in all on the free plan, and during a deploy the old
 * and the new API run side by side with the start-up scripts, so there the default is 6.
 */
export function createPrismaClient(connectionString: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({
      ...poolTarget(connectionString),
      max: Number(process.env.DATABASE_POOL_MAX ?? (/\.pooler\.supabase\.com[:/]/i.test(connectionString) ? 6 : 10)),
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
      query_timeout: 60_000,
    }),
  });
}

export { seedReference } from './reference';
