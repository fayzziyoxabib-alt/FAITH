#!/usr/bin/env node
/**
 * Moves FAITH's settings from Render to the GitHub secret ENV_FILE, for the move to our own server.
 * Run by the owner, in their own terminal:
 *
 *   node scripts/env-from-render.mjs
 *
 * It asks for a Render API key (Render > Account Settings > API Keys), which is not shown, not
 * stored and sent only to Render. Values are never printed: only names, and whether each is there.
 *
 * It fills the empty lines of ENV_FILE.txt (kept out of Git), has the deploy's own check look at the
 * result, and then sets the secret. Nothing on Render is changed.
 */
/* global AbortSignal */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

const root = resolve(import.meta.dirname, '..');
const file = join(root, 'ENV_FILE.txt');
const API = process.env.RENDER_API ?? 'https://api.render.com/v1';
const SERVICE = 'faith-api';
const REPO = 'fayzziyoxabib-alt/FAITH';
/** Without these the site would open without its data or its founder. */
const NEEDED = ['APP_ENCRYPTION_KEY', 'FOUNDER_EMAILS', 'S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];

// Ends by itself rather than through process.exit, which on Windows can crash with a request still closing.
const stop = (message) => {
  throw new Error(message);
};
process.on('uncaughtException', (err) => {
  console.error(`\nTO'XTADI: ${err.message}`);
  process.exitCode = 1;
});

/** Asks for the key without showing what is typed or pasted. */
function askKey() {
  if (!process.stdin.isTTY) return Promise.resolve(readFileSync(0, 'utf8').trim());
  process.stdout.write("Render'dan kalitni NUSXALANG, keyin shu yerda faqat Enter bosing: ");
  const quiet = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, done) => done() }), terminal: true });
  return new Promise((done) => quiet.question('', (answer) => {
    quiet.close();
    console.log('');
    done(answer.trim() || clipboard());
  }));
}

/** What was copied last. Pasting into a terminal can go wrong unseen; copying does not. */
function clipboard() {
  const run = spawnSync('powershell.exe', ['-NoProfile', '-Command', 'Get-Clipboard -Raw'], { encoding: 'utf8' });
  return run.stdout?.trim() ?? '';
}

async function render(path, key) {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${key}`, accept: 'application/json', connection: 'close' }, signal: AbortSignal.timeout(30_000) })
    .catch(() => stop("Render javob bermadi. Internetni tekshirib, qayta urinib ko'ring."));
  if (res.status === 401) stop("Render bu kalitni tanimadi (401). Kalit o'chirilgan yoki to'liq nusxalanmagan. Yangi kalit yarating.");
  if (res.status === 403) {
    // Render names the permissions it wants; there is nothing secret in its answer.
    const why = await res.json().catch(() => null);
    stop(`kalit to'g'ri, lekin ruxsati yetmaydi (403).\nRender javobi: ${[why?.code, why?.message].filter(Boolean).join(': ') || 'sababi aytilmagan'}`);
  }
  if (!res.ok) stop(`Render xato qaytardi (${res.status}).`);
  return res.json();
}

const typed = await askKey();
// Render's keys start with rnd_; whatever else came along with it in the copy is left out.
const key = /rnd_[A-Za-z0-9_-]+/.exec(typed)?.[0];
if (!key) stop(typed ? "nusxalangan matn Render kaliti emas: kalit \"rnd_\" bilan boshlanadi. Render'da kalitning o'zini nusxalang." : "hech narsa nusxalanmagan. Render'da kalitni nusxalab, qayta urinib ko'ring.");
console.log(`Kalit olindi (${key.length} belgi), Render'dan so'ralyapti...`);

const services = (await render(`/services?name=${SERVICE}&limit=20`, key)).map((r) => r.service).filter((s) => s?.name === SERVICE);
if (services.length !== 1) stop(`Render'da "${SERVICE}" topilmadi: bu kalit boshqa hisobniki bo'lishi mumkin.`);

const found = new Map();
let cursor = '';
for (;;) {
  const page = await render(`/services/${services[0].id}/env-vars?limit=100${cursor && `&cursor=${encodeURIComponent(cursor)}`}`, key);
  for (const row of page) if (row.envVar?.value) found.set(row.envVar.key, row.envVar.value);
  if (page.length < 100) break;
  cursor = page.at(-1).cursor;
}

// Only the lines left empty are filled: what is already written stays.
const lines = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => {
  const name = /^([A-Z0-9_]+)=\s*$/.exec(line)?.[1];
  const value = name && found.get(name);
  if (!value) return line;
  if (/[\r\n]/.test(value)) stop(`${name} bir necha qatorli, uni qo'lda ko'chirish kerak.`);
  // Quoted only when the file's own rules would otherwise cut the value short.
  return `${name}=${/[\s#"'`]/.test(value) ? (value.includes("'") ? `"${value}"` : `'${value}'`) : value}`;
});
const text = lines.join('\n');
const filled = new Set(lines.flatMap((l) => /^([A-Z0-9_]+)=./.exec(l)?.[1] ?? []));
for (const line of lines.slice(0, 14)) {
  const name = /^([A-Z0-9_]+)=/.exec(line)?.[1];
  if (name) console.log(`  ${filled.has(name) ? 'bor  ' : "yo'q "} ${name}`);
}
const missing = NEEDED.filter((name) => !filled.has(name));
if (missing.length) stop(`Render'da bular topilmadi: ${missing.join(', ')}. GitHub'ga hech narsa qo'yilmadi.`);

const out = mkdtempSync(join(tmpdir(), 'faith-env-'));
let check;
try {
  writeFileSync(join(out, 'env'), text, { mode: 0o600 });
  check = spawnSync(process.execPath, [join(root, 'infrastructure/deploy/check-env.mjs'), join(out, 'env'), out], { encoding: 'utf8' });
} finally {
  // Before anything can end the program: the copy holds every secret.
  rmSync(out, { recursive: true, force: true });
}
if (check.status !== 0) stop(`sozlamalarda xato bor:\n${check.stderr.trim()}`);
writeFileSync(file, text, { mode: 0o600 });

const set = process.argv.includes('--no-github') ? { status: 0 } : spawnSync('gh', ['secret', 'set', 'ENV_FILE', '--repo', REPO], { input: text, encoding: 'utf8' });
if (set.status !== 0) {
  stop(`fayl to'ldirildi, lekin GitHub secretni qabul qilmadi. ENV_FILE.txt dagi hamma matnni nusxalab, shu yerga qo'ying:\nhttps://github.com/${REPO}/settings/secrets/actions`);
}
console.log('\nTAYYOR. ENV_FILE GitHub\'ga qo\'yildi. Endi Claude\'ga "tayyor" deb yozing.');
console.log("Render'dagi API kalitni endi o'chirib tashlasangiz bo'ladi.");
