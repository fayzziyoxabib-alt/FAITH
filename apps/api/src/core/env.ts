import { config as loadDotenv } from 'dotenv';
import { resolve } from 'node:path';
import { z } from 'zod';

loadDotenv({ path: resolve(__dirname, '../../../../.env'), quiet: true });

const bool = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');
const secret = z.string().min(32, 'must be at least 32 characters; see .env.example');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().optional(),
  WEB_ORIGIN: z.string().url().default('http://localhost:3000'),
  // On Render the service's public address arrives as RENDER_EXTERNAL_URL.
  API_ORIGIN: z.string().url().default(process.env.RENDER_EXTERNAL_URL || 'http://localhost:4000'),
  API_PORT: z.coerce.number().default(4000),
  /**
   * A public demonstration on real hosting: payments stay simulated and email is recorded, not
   * sent, while everything else runs in production mode. The development mailbox stays closed.
   */
  PUBLIC_DEMO: bool.default(false),
  /**
   * Video, chat and broadcasts only inside the FAITH apps. `off` opens them to browsers, for local
   * development and tests; the founder's switch in Admin > Settings overrides either.
   */
  APP_GATE: z.enum(['on', 'off']).default(process.env.NODE_ENV === 'production' ? 'on' : 'off'),
  /** Runs the outbox and webhook loop inside the API process, for hosts without a worker. */
  RUN_WORKER: bool.default(false),
  /**
   * On Render's free plan: ping the service's own public address every ten minutes so it never
   * falls asleep and no visitor waits for a cold start. Set to false on a paid, always-on plan.
   */
  KEEP_AWAKE: bool.default(true),
  /**
   * Nightly encrypted database backup into object storage, made by the API itself (needs
   * RUN_WORKER). On by default in production. The key is BACKUP_PASSPHRASE, else APP_ENCRYPTION_KEY.
   */
  BACKUP_ENABLED: bool.default(process.env.NODE_ENV === 'production'),
  BACKUP_PASSPHRASE: z.string().min(16, 'must be at least 16 characters').optional(),
  BACKUP_KEEP_DAYS: z.coerce.number().int().min(3).max(365).default(14),
  /** Proxy hops in front of the API: 1 for a load balancer, 2 behind the web app's rewrite too. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
  APP_ENCRYPTION_KEY: secret,
  DOWNLOAD_SIGNING_SECRET: secret,
  MOCK_PAYMENT_WEBHOOK_SECRET: secret,
  /**
   * `transfer`: the payer sends money to FAITH's own card (set in the admin console), uploads the
   * receipt, and FAITH's staff confirm it. Used until a payment partner (Click, Payme) is connected.
   */
  PAYMENT_PROVIDER: z.enum(['mock', 'transfer', 'click', 'payme', 'stripe']).default('mock'),
  ALLOW_MOCK_PAYMENTS: bool,
  /**
   * The dollar price of TON, for payers who pay FAITH's wallet in TON rather than USD₮ (whose
   * amount comes from the Central Bank's dollar rate). `off` turns the TON option off.
   */
  /**
   * Where a request left on the About page goes: the founder's lead inbox, which takes a phone
   * number and a name. `off` closes the form.
   */
  LEAD_URL: z.string().trim().default('https://backend.prohome.uz/api/v1/leeds/external/107').transform((v) => (v === 'off' ? '' : v)),
  TON_PRICE_URL: z.string().trim().default('https://tonapi.io/v2/rates?tokens=ton&currencies=usd').transform((v) => (v === 'off' ? '' : v)),
  CLICK_MERCHANT_ID: z.string().optional(),
  CLICK_SECRET_KEY: z.string().optional(),
  PAYME_MERCHANT_ID: z.string().optional(),
  PAYME_SECRET_KEY: z.string().optional(),
  STRIPE_SECRET_KEY: z.string().optional(),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_DIR: z.string().default(resolve(__dirname, '../../../../.dev/storage')),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** `smtp` sends real email through SMTP_URL (for example Resend, Postmark or Gmail); `dev` only records it. */
  EMAIL_DRIVER: z.enum(['dev', 'smtp']).default(process.env.SMTP_URL ? 'smtp' : 'dev'),
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().default('FAITH <no-reply@faith.local>'),
  /**
   * DRM for paid video. `vdocipher` hosts paid video encrypted with Widevine and FairPlay and
   * serves it through its own player; the key never reaches page code. `none` keeps paid video on
   * FAITH's own protected stream. `fake` is a stand-in for tests and is refused in production.
   */
  DRM_PROVIDER: z.enum(['none', 'vdocipher', 'fake']).default(process.env.VDOCIPHER_API_SECRET ? 'vdocipher' : 'none'),
  VDOCIPHER_API_SECRET: z.string().optional(),
  /**
   * The media server for meetings, voice rooms and live broadcasts. `livekit` works with
   * LiveKit Cloud (free Build plan: no card, hard monthly cap, never billed) or a self-hosted
   * LiveKit server; `none` keeps chat live and switches calls off. `fake` is for tests only.
   */
  MEDIA_PROVIDER: z.enum(['none', 'livekit', 'fake']).default(process.env.LIVEKIT_API_SECRET ? 'livekit' : 'none'),
  /** wss://<project>.livekit.cloud, or wss://media.example.com for a self-hosted server. */
  LIVEKIT_URL: z.string().trim().optional(),
  LIVEKIT_API_KEY: z.string().trim().optional(),
  LIVEKIT_API_SECRET: z.string().trim().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-opus-5-5'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Comma-separated emails of the platform founders (proven through Google or Apple). */
  FOUNDER_EMAILS: z.string().optional(),
  APPLE_CLIENT_ID: z.string().optional(),
  APPLE_TEAM_ID: z.string().optional(),
  APPLE_KEY_ID: z.string().optional(),
  APPLE_PRIVATE_KEY: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

function load(): Env {
  const clean = Object.fromEntries(
    Object.entries(process.env).filter(([, v]) => v !== ''),
  );
  const parsed = schema.safeParse(clean);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n${lines.join('\n')}`);
  }
  const env = parsed.data;
  if (env.STORAGE_DRIVER === 's3') {
    const missing = (['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'] as const).filter((k) => !env[k]);
    if (missing.length) throw new Error(`STORAGE_DRIVER=s3 needs ${missing.join(', ')}.`);
  }
  if (env.EMAIL_DRIVER === 'smtp' && !env.SMTP_URL) throw new Error('EMAIL_DRIVER=smtp needs SMTP_URL.');
  if (env.DRM_PROVIDER === 'vdocipher' && !env.VDOCIPHER_API_SECRET) throw new Error('DRM_PROVIDER=vdocipher needs VDOCIPHER_API_SECRET.');
  if (env.DRM_PROVIDER === 'fake' && env.NODE_ENV === 'production') throw new Error('DRM_PROVIDER=fake cannot run in production.');
  if (env.MEDIA_PROVIDER === 'livekit') {
    // The LiveKit dashboard shows the project address with https://; the media server is reached with wss://.
    if (env.LIVEKIT_URL) env.LIVEKIT_URL = env.LIVEKIT_URL.replace(/^http(s?):\/\//i, 'ws$1://').replace(/\/+$/, '');
    const missing = (['LIVEKIT_URL', 'LIVEKIT_API_KEY', 'LIVEKIT_API_SECRET'] as const).filter((k) => !env[k]);
    const problem = missing.length
      ? `needs ${missing.join(', ')}`
      : !/^wss?:\/\/[^\s/]+$/i.test(env.LIVEKIT_URL!) ? 'needs LIVEKIT_URL like wss://<project>.livekit.cloud' : null;
    // Calls are one feature among many: a mistyped setting switches them off and says so in the log,
    // and the rest of FAITH keeps running instead of failing to start.
    if (problem) {
      console.error(`Calls are switched off: MEDIA_PROVIDER=livekit ${problem}.`);
      env.MEDIA_PROVIDER = 'none';
    }
  }
  if (env.MEDIA_PROVIDER === 'fake' && env.NODE_ENV === 'production') throw new Error('MEDIA_PROVIDER=fake cannot run in production.');
  // Pretend payments never run on a production server, demo or not: they would mark orders paid.
  if (env.NODE_ENV === 'production' && (env.PAYMENT_PROVIDER === 'mock' || env.ALLOW_MOCK_PAYMENTS)) {
    throw new Error('The mock payment provider cannot run with NODE_ENV=production.');
  }
  if (env.NODE_ENV === 'production' && !env.PUBLIC_DEMO && env.EMAIL_DRIVER === 'dev') throw new Error('EMAIL_DRIVER=dev cannot run in production.');
  return env;
}

export const env = load();
export const isProd = env.NODE_ENV === 'production';
/** A demo that cannot send mail marks new addresses as verified; once mail is real, people verify. */
export const autoVerifyEmail = env.PUBLIC_DEMO && env.EMAIL_DRIVER !== 'smtp';
