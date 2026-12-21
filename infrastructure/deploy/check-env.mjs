#!/usr/bin/env node
/**
 * Checks ENV_FILE before anything is built, and says in one go what is wrong with it. Never prints
 * a value: deploy logs may be read by others.
 *
 *   node check-env.mjs <env file> <output folder> [trial]
 *
 * A trial uses its own database, payments and mail (compose.trial.yml), so what is wrong with those
 * is only listed then, for the day the site goes live.
 *
 * Writes for deploy.sh: `db-password` (when the database runs on this server) and `settings`
 * (DB_LOCAL, POSTGRES_USER, POSTGRES_DB, MEDIA_ORIGIN).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

const [file, out, mode] = process.argv.slice(2);
// The same parser `node --env-file` uses when the API starts.
const env = Object.fromEntries(Object.entries(parseEnv(readFileSync(file, 'utf8'))).filter(([, v]) => v.trim() !== ''));
const errors = [];
const notes = [];
/** Matters only once people can reach the site. */
const live = (problem) => (mode === 'trial' ? notes.push(`before going live: ${problem}`) : errors.push(problem));
const LOOPBACK = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|0\.0\.0\.0)$/i;

const url = (name) => {
  try {
    return new URL(env[name]);
  } catch {
    errors.push(`${name} is not a valid address (special characters in a password must be percent-encoded)`);
    return null;
  }
};

const settings = { DB_LOCAL: 'false', POSTGRES_USER: 'faith', POSTGRES_DB: 'faith', MEDIA_ORIGIN: '' };
let password = '';
if (!env.DATABASE_URL) live('DATABASE_URL is missing');
else {
  const db = url('DATABASE_URL');
  if (db && LOOPBACK.test(db.hostname)) {
    live('DATABASE_URL points at localhost, which inside a container is the container itself. For a database on this server use postgresql://faith:<password>@postgres:5432/faith');
  } else if (db?.hostname === 'postgres') {
    settings.DB_LOCAL = 'true';
    settings.POSTGRES_USER = decodeURIComponent(db.username);
    settings.POSTGRES_DB = db.pathname.slice(1);
    password = decodeURIComponent(db.password);
    if (!/^[a-z_][a-z0-9_]*$/.test(settings.POSTGRES_USER) || !/^[a-z_][a-z0-9_]*$/.test(settings.POSTGRES_DB)) {
      errors.push('DATABASE_URL: the user and database names may hold only a-z, 0-9 and _');
    }
    if (db.port && db.port !== '5432') errors.push('DATABASE_URL: the database on this server listens on port 5432');
    if (/CHOOSE_A_LONG_PASSWORD/i.test(password)) errors.push('DATABASE_URL: replace the example password with your own');
    else if (password.length < 16) errors.push('DATABASE_URL: the database password must have at least 16 characters');
  }
}

for (const name of ['APP_ENCRYPTION_KEY', 'DOWNLOAD_SIGNING_SECRET', 'MOCK_PAYMENT_WEBHOOK_SECRET']) {
  if ((env[name] ?? '').length < 32) errors.push(`${name} is missing or shorter than 32 characters`);
}
for (const name of ['REDIS_URL', 'S3_ENDPOINT', 'LIVEKIT_URL', 'SMTP_URL']) {
  if (env[name] && LOOPBACK.test(url(name)?.hostname ?? '')) errors.push(`${name} points at localhost, which a container cannot reach`);
}

// The simulator marks orders paid without money, so it never reaches the live site, demo or not.
if ((env.PAYMENT_PROVIDER ?? 'mock') === 'mock') live('PAYMENT_PROVIDER is mock (or missing): set PAYMENT_PROVIDER=transfer');
if (env.ALLOW_MOCK_PAYMENTS === 'true') live('ALLOW_MOCK_PAYMENTS must be false');

const mailOn = !!env.SMTP_URL && env.EMAIL_DRIVER !== 'dev';
if (!mailOn && env.PUBLIC_DEMO !== 'true') live('email is not set up: add SMTP_URL and EMAIL_FROM (and remove EMAIL_DRIVER=dev), or keep PUBLIC_DEMO=true as on Render');
else if (!mailOn) notes.push('no SMTP_URL: confirmation and password emails are not sent');

if (env.STORAGE_DRIVER === 's3') {
  for (const name of ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY']) if (!env[name]) errors.push(`STORAGE_DRIVER=s3 needs ${name}`);
} else {
  notes.push('STORAGE_DRIVER is not s3: files and backups stay on this server only, recordings are off, and an empty database is not restored from a backup');
}
if (!env.FOUNDER_EMAILS) notes.push('no FOUNDER_EMAILS: nobody becomes the founder by signing in');
if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) notes.push('no GOOGLE_CLIENT_ID/SECRET: the Google button is hidden');

if (env.MEDIA_ORIGIN) {
  if (/^[\w.:/*, -]+$/.test(env.MEDIA_ORIGIN)) settings.MEDIA_ORIGIN = env.MEDIA_ORIGIN;
  else errors.push('MEDIA_ORIGIN holds characters an address cannot have');
}

for (const n of notes) console.log(`note: ${n}`);
if (errors.length) {
  for (const e of errors) console.error(`ENV_FILE: ${e}`);
  process.exit(1);
}
writeFileSync(join(out, 'db-password'), password);
writeFileSync(join(out, 'settings'), Object.entries(settings).map(([k, v]) => `${k}=${v}\n`).join(''));
