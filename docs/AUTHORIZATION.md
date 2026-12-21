# Authorization

Every decision is made on the server. The web app hides what a person cannot use, but hiding is
never the protection.

## Identity

One account per person. Roles are added to that account; nobody signs up twice to sell or hire.
A person chooses a workspace (Personal, Seller, Creator, Career, Freelance, Brand, Developer) and
the API remembers it, but the workspace only changes navigation, not permissions.

## Roles

Self-assignable: `customer`, `job_seeker`, `freelancer`, `seller`, `creator`, `developer`,
`brand`, `business_owner`. Onboarding answers map to these (`packages/config`, `PERSONAS`).

Staff roles, granted only by an administrator and recorded in the audit log: `moderator`,
`finance`, `support`, `admin`, `super_admin`.

## Permissions

Routes declare `@RequirePermission('...')`. The full map lives in `packages/config`
(`ROLE_PERMISSIONS`). Highlights:

| Role | Permissions |
| --- | --- |
| customer | marketplace.buy |
| seller | store.manage, product.manage, order.sell.read, refund.manage, payout.request, course.manage, community.manage |
| creator | campaign.participate plus the seller set for their own store |
| developer | app.manage, apikey.manage, webhook.manage, payout.request |
| brand | campaign.manage, job.post |
| moderator | admin.access and moderation of users, marketplace, rewards, jobs, apps, ads, verification |
| finance | admin.access, admin.finance.read, admin.finance.write, admin.audit.read |
| admin | All admin permissions except admin.finance.write |

## The founder and issued accounts

The `founder` role holds every permission and workspace, counts as Pro, and acts as the owner of any
organization. `admin.launch.reset` and `admin.accounts.issue` belong to it alone.

`POST /v1/admin/accounts` makes a login for staff or for a campus, after a sign-in within the last two hours.
The password is shown once and stored as a hash; the address is under `accounts.faith.invalid`, so it can never
receive mail or be claimed by a sign-up. Only these accounts can have their password reset by the founder.

## Apps only

Routes marked `@AppOnly()` (posting and watching video, chat messages, broadcasts) refuse browsers with
`APP_REQUIRED` while `security.appOnly` is on; unset, it follows `APP_GATE` (on in production). Meetings have
their own switch, `security.appOnlyMeetings`, off by default. The apps name themselves with `FAITHApp/<version>`
or the `faith_app` cookie. Both can be faked: this keeps ordinary browsers out, and is not what decides access.

## Ownership

Permissions say what kind of action is allowed. Services then check ownership on every row:
a seller can only touch their own stores, a reviewer cannot review their own submission, a
person cannot buy their own product or apply to their own organisation's job.

## Plans

`@RequireFeature()` gates Pro capabilities by entitlement, not by role. Free and Pro limits are
in `packages/config` (`FREE_LIMITS`, `PRO_LIMITS`). The Pro price is not set by the code; until
staff set it in Admin → Settings, upgrading is closed.

A free account only looks and buys: it watches, searches, buys and studies what it bought, and it
may answer someone who wrote to it first. Everything else works only while Pro is active: every
role that sells or publishes, and through `@RequirePro()` (`mayWork`) the routes that hang on no
role, such as publishing a video, comments, starting a conversation, community posts and chat, and
hosting a meeting. Pro is read from the subscription on every request, so the tools close the
moment the period ends. A campus's rector, teachers and students and staff do not need Pro.

When Pro ends, the worker (`holdListings`, every five minutes) takes the person's products (a
course's and a paid video's included), services and jobs off sale and records each in `PlanHold`;
paying again puts them back at once (`releaseHolds`). Buyers keep what they bought, and nothing is
deleted.

Pro is monthly or yearly. A first month at `introMonthlyMinor` is given once, to someone who never
had Pro, decided on the server. Nothing renews by itself yet: three days before a period ends the
person is reminded (`remindRenewals`), and a period paid ahead starts when the current one ends.

## Sensitive actions

Admin actions that move money or change rules require an explicit `confirm: true` in the body
and are written to `AuditLog` with the actor, the action and its target. The web app asks
for confirmation in a dialog before sending them.

## API keys

Keys carry scopes and an environment. A sandbox key can never read real records. Revoked keys
stop working immediately. Installing an app asks the person to approve each permission.
