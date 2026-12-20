# FAITH status

## Version 2, 2026-12-20

Every result here comes from a command that was run on that day. The sections below it are older.

| Check | Result |
| --- | --- |
| API tests on PostgreSQL, 7 of them new (`apps/api/test/v2.test.ts`) | 149/149 |
| Unit tests | 43/43 |
| `tsc`, ESLint, `i18n:check` (2,922 keys in 8 languages) | Pass |
| Next.js production build | Passes |
| Call controls at 320, 360 and 430 px | Six buttons, all inside the dock, no scrolling |
| Application to issued login, paid video, recordings, apps-only wall, walked in a browser on a phone size | No page errors, no sideways overflow |
| Playwright journeys on the production build | 7/7, and 33/33 for widths, languages and accessibility. Three expectations older than 4 December were updated |
| FAITH Admin for Windows, built and opened against the local site | Opens on `/console`; staff land in `/admin` |
| Android: signed APK and Play bundle | Both build; never run on a phone |

Not checked:
- **Recording with the real LiveKit server.** Only the stand-in was used. The free plan records 60 minutes a month.
- Two people in one call with real video on a phone.
- iOS and macOS: they need a Mac.
- Translations other than Uzbek, Russian and English have had no native review.

# Earlier status

Last updated 2026-11-08 (second round). Every result below comes from a command that was actually run.

## Verified

| Check | Result |
| --- | --- |
| `pnpm build` (packages, API, worker, Next.js production build) | Passes |
| `pnpm typecheck` (all packages, apps and the sample app) | Passes |
| `pnpm lint` | Passes |
| `pnpm i18n:check` | Passes: 1345 keys in 8 languages |
| `pnpm test:unit` | 21/21 |
| `pnpm test:api` (real PostgreSQL) | 66/66 |
| Playwright on the production build, fresh database (first round) | 38/39 first run; the one failure is explained below and passes on rerun |
| Playwright on the dev server after the second round of design work | 36/39 first run; the three failures are explained below and all pass on rerun |
| `node scripts/example-smoke.mjs` | Passes: real simulated order, signed webhook verified by the sample app, scoped key read through the SDK |
| `pnpm bootstrap` from nothing (no `.env`, no database) | Passes in about 45 s |
| `pnpm dev` | Database, API, web and worker all start; pages answer 200 |
| `pnpm start` | Compiled API, web and worker start; the worker drains the Postgres outbox |

### Fixed during this round

- **Form dialogs never closed after saving.** The page behind stayed hidden, so, for example,
  a developer could not reach "Submit for review" after adding a version. Dialogs now close on
  success. The app submission journey passes.
- **Stale cached data after rebuilding the database.** The web app caches public answers for a
  minute; after a rebuild, job links pointed at rows that no longer existed for that minute.
  `pnpm bootstrap` and `pnpm db:reset` now clear that cache.
- **Kazakh letters fell back to another font** (Manrope has no ұ, ү, ғ). Display and interface
  fonts are now Onest and Geist, which cover Uzbek, Russian and Kazakh fully.
- Reward rules with a unit of one read "per 1 leads"; they now read "per lead" in all languages.

### Second round

- New: button ripple, light sweep, arrow "go" and magnet pull; one fixed ambient background
  for whole pages (no seams between sections); rolling wave background on sign-up and sign-in;
  the FAITH economy as a scroll-driven three.js story (eight particle shapes); frosted glass
  dashboards with a time-of-day greeting, column and donut charts, and icon stat cards.
- The three first-run failures: the greeting text changed by design (test updated); the dev
  server keeps its own data cache, which `pnpm bootstrap` did not clear, so one job link pointed
  at a row from the previous database (both caches are now cleared); the computer went to sleep
  mid-test (`ERR_NETWORK_IO_SUSPENDED`). All three pass on rerun.

### Motion switch

On a computer with Windows "Animation effects" turned off, browsers ask sites to reduce motion,
so FAITH showed its still fallbacks (including the plain tab list for the economy section). The
header now has a ⚡ switch that turns motion on for this device, and the still fallback draws
each part as a point shape instead of a bare diagram. Covered by a new browser test.

### Showcase account

`pnpm showcase` adds `fayzziyo@faith.dev` on top of the demo data: every role including super
admin, three stores and ten products, 150 clients and 370 paid orders (about $4.5M through the
payment simulator, spread over four months), 11 refunds, reviews, three funded campaigns with 24
creators, jobs with applicants, nine advisory projects, two published apps with 127 installs and
about $2.3M of payouts marked paid. It ran once, end to end, on a fresh database.

### Changed on purpose

- The "no canvas on sign-in" test became "no three.js on sign-in": the new sign-in page has a
  small decorative WebGL shader (no three.js, hidden from assistive technology, never blocking
  the form) and a static fallback, covered by a new test.

## Design

Pure black and neon green, light-follows-pointer buttons with press bloom, black-glass sign-in
over a lit horizon, View Transitions between pages with a neon progress line. See
`docs/DESIGN_SYSTEM.md`. Checked by screenshot: home, sign-up, marketplace, rewards and the seller
dashboard at desktop width; sign-up at 375 px; the marketplace in the light theme. Arabic RTL
and the full page list at 375/768/1440/1920 px are covered by the browser tests, not by eye.

## Not run

- Docker Compose and the Dockerfile: Docker is not installed here.
- The GitHub Actions workflow: not pushed or run on GitHub.
- Lighthouse.
- The BullMQ path (no Redis available).

## Not built

- Apple sign-in. Its button is visibly disabled and says it is not connected.
- Phone number at sign-up. The reference design had one; the form uses a password field instead,
  because accounts sign in with a password and no phone verification exists.
- Downloadable campaign reports (CSV/PDF). A JSON route exists.
- Content scheduling, live streaming, video transcoding (flagged off until infrastructure exists).

## Never tested live

- S3, SMTP, Google login, the Anthropic adapter.
- Click, Payme and Stripe are disabled adapters. No real money can move.
- The legal texts (`apps/web/src/content/legal.ts`) have not been reviewed by a lawyer. Translations other than English have had no native review.

## Local data

`.dev/postgres` holds a freshly seeded demo database. Earlier databases with test data were
set aside, not deleted: `.dev/postgres-before-bootstrap-20261108`, `.dev/postgres-e2e-20261108`
and `.dev/postgres-e2e-20261108b`, plus the earlier `.env` in `.dev/env.before-bootstrap-20261108`.
They are git-ignored and can be removed when no longer needed.

Running the browser suite writes test records and a $19/$190 Pro price into the database it runs
against. That price is a test fixture, not a business decision. Rebuild with `pnpm db:reset`.
