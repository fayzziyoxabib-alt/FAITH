#!/usr/bin/env node
/**
 * Start command for the public demo on Render (see render.yaml).
 *
 * 1. Applies database migrations, before anything serves traffic.
 * 2. If the database is brand new, restores the newest backup into it (restore-latest-backup.mjs).
 * 3. Starts the API, which also runs the worker loop (RUN_WORKER=true).
 * 4. In the background, makes sure the reference data exists (roles, plans, categories). With
 *    SEED_DEMO=true it also fills the demo world: the main seed, the showcase account, covers.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const prisma = createRequire(join(root, 'packages/database/package.json')).resolve('prisma/build/index.js');

if (!process.env.DATABASE_URL) {
  console.error('[faith] DATABASE_URL is not set. Add the Supabase Session pooler address in the service Environment tab, then deploy again.');
  process.exit(1);
}

// The two easy mistakes when the address is pasted by hand, told plainly instead of a driver error.
try {
  if (/\[[^\]]*password[^\]]*\]/i.test(decodeURIComponent(process.env.DATABASE_URL))) throw new Error('it still has the password placeholder in it');
  new URL(process.env.DATABASE_URL);
} catch (err) {
  console.error(`[faith] DATABASE_URL is not usable: ${/placeholder/.test(err.message) ? err.message : 'it is not a valid address (special characters in the password must be percent-encoded)'}.`);
  process.exit(1);
}

// Prisma's migration engine reads TLS from the URL: a hosted database that was pasted without
// ?sslmode gets an encrypted connection for the migrations too (the API itself checks the
// certificate, see packages/database/src/tls.ts).
const migrateUrl = (() => {
  try {
    const u = new URL(process.env.DATABASE_URL);
    if (!u.searchParams.has('sslmode') && /(^|\.)(supabase\.(co|com)|neon\.tech)$/i.test(u.hostname)) u.searchParams.set('sslmode', 'require');
    return u.toString();
  } catch {
    return process.env.DATABASE_URL;
  }
})();
const migrate = spawnSync(process.execPath, [prisma, 'migrate', 'deploy'], {
  cwd: join(root, 'packages/database'),
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: migrateUrl },
});
if (migrate.status !== 0) process.exit(migrate.status ?? 1);

// A brand-new database gets the newest backup before anything else writes to it.
const restore = spawnSync(process.execPath, ['scripts/restore-latest-backup.mjs'], { cwd: root, stdio: 'inherit' });
if (restore.status !== 0) process.exit(restore.status ?? 1);

const api = spawn(process.execPath, ['apps/api/dist/main.js'], { cwd: root, stdio: 'inherit' });
api.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => api.kill(signal));

// Sample data is opt-in: a platform with real members must never have the demo world poured
// back in on a restart. Set SEED_DEMO=true only for a showroom installation.
const steps = process.env.SEED_DEMO === 'true'
  ? [['apps/api/dist/seed.js'], ['apps/api/dist/seed-showcase.js'], ['scripts/covers.mjs']]
  : [['apps/api/dist/seed-reference.js']];
for (const args of steps) {
  const result = await new Promise((done) => {
    const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit' });
    child.on('exit', done);
  });
  if (result !== 0) {
    console.error(`[faith] ${args[0]} failed with ${result}; the API keeps running.`);
    break;
  }
}
