#!/usr/bin/env node
/**
 * Fills a brand-new database with FAITH's newest backup from object storage, before the API starts.
 * Run by scripts/render-start.mjs on every start, right after the migrations:
 *
 *   - the database holds any row at all: nothing happens (every normal start);
 *   - it is empty and object storage has a backup: the newest one is restored;
 *   - it is empty and there has never been a backup: nothing happens, a new platform starts.
 *
 * Moving to a new database is therefore one step: point DATABASE_URL at it. When a backup exists
 * but cannot be read, the start fails instead of opening an empty platform over it.
 *
 * RESTORE_BACKUP=off turns this off; RESTORE_BACKUP=faith-YYYYMMDDTHHMMSSZ.faithbk picks one backup.
 * Uses DATABASE_URL, the S3_* settings and BACKUP_PASSPHRASE or APP_ENCRYPTION_KEY, as the API does.
 */
import { spawnSync } from 'node:child_process';
import { createWriteStream, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

const root = resolve(import.meta.dirname, '..');
const requireDb = createRequire(join(root, 'packages/database/package.json'));
const requireApi = createRequire(join(root, 'apps/api/package.json'));
// Must match apps/api/src/core/backup.service.ts.
const PREFIX = 'backups/app/';
const NAME = /^faith-\d{8}T\d{6}Z\.faithbk$/;

const say = (message) => console.log(`[restore] ${message}`);
const env = process.env;
const wanted = (env.RESTORE_BACKUP ?? '').trim();

async function isEmpty() {
  const { Client } = requireDb('pg');
  const { poolTarget } = requireDb('./dist/tls.js');
  const db = new Client({ ...poolTarget(env.DATABASE_URL), connectionTimeoutMillis: 20_000 });
  await db.connect();
  try {
    const tables = (await db.query(`
      SELECT quote_ident(table_name) AS t FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'`)).rows;
    if (!tables.length) return true;
    return !(await db.query(`SELECT ${tables.map((r) => `EXISTS (SELECT 1 FROM ${r.t})`).join(' OR ')} AS has`)).rows[0].has;
  } finally {
    await db.end();
  }
}

async function main() {
  if (wanted.toLowerCase() === 'off' || env.STORAGE_DRIVER !== 's3') return;
  if (wanted && !NAME.test(wanted)) throw new Error('RESTORE_BACKUP must be "off" or the name of a backup (faith-YYYYMMDDTHHMMSSZ.faithbk).');
  if (!(await isEmpty())) return;

  const { S3Client, ListObjectsV2Command, GetObjectCommand } = requireApi('@aws-sdk/client-s3');
  const s3 = new S3Client({
    region: env.S3_REGION || 'auto',
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: true,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  let name = wanted;
  if (!name) {
    const names = [];
    let token;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: env.S3_BUCKET, Prefix: PREFIX, ContinuationToken: token }));
      for (const o of page.Contents ?? []) names.push(o.Key.slice(PREFIX.length));
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    // The names carry the UTC time, so the last in name order is the newest.
    name = names.filter((n) => NAME.test(n)).sort().at(-1);
  }
  if (!name) return say('the database is empty and there is no backup: starting a new platform');

  say(`the database is empty: restoring ${name}`);
  const dir = mkdtempSync(join(tmpdir(), 'faith-restore-'));
  try {
    const file = join(dir, name);
    const object = await s3.send(new GetObjectCommand({ Bucket: env.S3_BUCKET, Key: PREFIX + name }));
    await pipeline(object.Body, createWriteStream(file));
    const run = spawnSync(process.execPath, [join(root, 'scripts/restore-backup.mjs'), file], {
      stdio: 'inherit',
      env: { ...env, TARGET_DATABASE_URL: env.DATABASE_URL },
    });
    if (run.status !== 0) throw new Error(`${name} could not be restored; the database is still empty`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(`[restore] ${err.message}. The API was not started, so nothing is written over the backups. Set RESTORE_BACKUP=off to start with an empty database on purpose.`);
  process.exit(1);
});
