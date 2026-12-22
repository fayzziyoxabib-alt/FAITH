import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { deliverWebhooks, drainOutbox, expireSubscriptions, expireUnpaidOrders, holdListings, purgeExpired, refreshRates, remindRenewals, settleBadges } from '@faith/automation';
import { BadgesService } from './identity/badges';
import { AppModule } from './app.module';
import { BackupService } from './core/backup.service';
import { configureApp, setupOpenApi } from './configure';
import { env } from './core/env';
import { logger } from './core/logger';
import { outboxSignal } from './core/outbox-signal';
import { PrismaService } from './core/prisma.service';

// A stray rejected promise is logged, not fatal; an uncaught exception leaves the process in an
// unknown state, so it is logged and the host (Render) starts a fresh one.
process.on('unhandledRejection', (reason) => logger.error({ err: reason }, 'unhandled promise rejection'));
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'uncaught exception, exiting');
  process.exit(1);
});

/** Timers started next to the API; cleared on shutdown so no tick runs against a closed database. */
const timers: NodeJS.Timeout[] = [];
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    stopping = true;
    timers.forEach(clearInterval);
  });
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true, logger: ['error', 'warn'] });
  configureApp(app);
  setupOpenApi(app);
  await app.listen(env.API_PORT);
  await app.get(BadgesService).boot().catch((err: unknown) => logger.error({ err }, 'badge start-up failed'));
  logger.info({ port: env.API_PORT }, 'FAITH API listening');
  if (env.RUN_WORKER) startWorker(app.get(PrismaService), app.get(BackupService));
  keepAwake();
}

/**
 * Render's free plan stops a web service after 15 minutes without inbound traffic; the next
 * visitor then waits for a cold start (a minute or more, longer on a busy host). A request to
 * the service's own public address goes through Render's edge and counts as inbound traffic.
 * One service awake all month stays within the free plan's monthly instance hours.
 */
function keepAwake() {
  const self = process.env.RENDER_EXTERNAL_URL;
  if (!self || !env.KEEP_AWAKE) return;
  const ping = () => {
    fetch(`${self}/v1/health`, { signal: AbortSignal.timeout(30_000) })
      .catch((err: unknown) => logger.warn({ err: (err as Error).message }, 'keep-awake ping failed'));
  };
  timers.push(setInterval(ping, 10 * 60_000));
  logger.info('keep-awake ping every 10 minutes');
}

/** The worker's loop, in this process: for hosts that offer one web service and no worker. */
function startWorker(prisma: PrismaService, backup: BackupService) {
  const opts = { encryptionKey: env.APP_ENCRYPTION_KEY, allowPrivateTargets: false };
  // Events are drained moments after they are written (outboxWritten wakes the loop); on its own
  // the loop looks every 4 s, and while nothing happens it backs off to every 15 s. That keeps a
  // quiet server's database and CPU nearly idle, and makes notifications quicker than polling did.
  let busy = false;
  let idle = 0;
  let next: NodeJS.Timeout | undefined;
  const schedule = (ms: number) => {
    clearTimeout(next);
    if (stopping) return;
    next = setTimeout(() => void tick(), ms);
    timers[0] = next;
  };
  const tick = async () => {
    if (busy) return schedule(1000);
    busy = true;
    let worked = false;
    try {
      const events = await drainOutbox(prisma.db);
      const hooks = await deliverWebhooks(prisma.db, opts);
      worked = events.processed + events.failed + hooks.delivered + hooks.failed > 0;
    } catch (err) {
      logger.error({ err }, 'worker tick failed');
    } finally {
      busy = false;
    }
    idle = worked ? 0 : idle + 1;
    schedule(worked ? 1000 : [4000, 8000][idle - 1] ?? 15_000);
  };
  next = setTimeout(() => void tick(), 4000);
  timers.unshift(next); // timers[0] always holds the loop's next tick
  outboxSignal.on('written', () => schedule(300));
  const purge = () => {
    purgeExpired(prisma.db)
      .then((r) => { if (Object.values(r).some(Boolean)) logger.info(r, 'old rows purged'); })
      .catch((err: unknown) => logger.error({ err }, 'purge failed'));
  };
  timers.push(
    setInterval(() => { expireSubscriptions(prisma.db).catch((err) => logger.error({ err }, 'expiry failed')); }, 3_600_000),
    setInterval(() => { settleBadges(prisma.db).catch((err) => logger.error({ err }, 'badges failed')); }, 300_000),
    // A listing of someone whose Pro ended goes off sale within five minutes, and back when Pro returns.
    setInterval(() => {
      holdListings(prisma.db)
        .then((r) => { if (r.held || r.released) logger.info(r, 'listings held or released'); })
        .catch((err: unknown) => logger.error({ err }, 'listing holds failed'));
    }, 300_000),
    setInterval(() => { expireUnpaidOrders(prisma.db).catch((err: unknown) => logger.error({ err }, 'unpaid order expiry failed')); }, 3_600_000),
    setInterval(() => { remindRenewals(prisma.db).catch((err: unknown) => logger.error({ err }, 'renewal reminders failed')); }, 3_600_000),
    setInterval(purge, 6 * 3_600_000),
    setTimeout(purge, 60_000),
  );
  if (env.BACKUP_ENABLED) {
    // Checked every half hour; a backup is made when the newest is older than 20 hours.
    const nightly = () => {
      backup.runIfDue().catch((err: unknown) => logger.error({ err }, 'database backup failed'));
    };
    timers.push(setInterval(nightly, 30 * 60_000), setTimeout(nightly, 3 * 60_000));
    logger.info('nightly database backup on');
  }
  // Official exchange rates: once at start, then every six hours. A failed fetch keeps the old rates.
  const rates = () => { refreshRates(prisma.db).then((r) => logger.info(r, 'exchange rates refreshed')).catch((err: unknown) => logger.warn({ err: (err as Error).message }, 'exchange rates not refreshed')); };
  rates();
  timers.push(setInterval(rates, 6 * 3_600_000));
  logger.info('worker running inside the API');
}

void bootstrap();
