# Vetted Coverage

Customers upload an insurance policy (PDF), pay $250 for a written review by a real person, and can add a 30-minute call
for $100. AI only writes an optional draft that reviewers see and customers never do.

**This repo is public.** Never commit secrets, customer data, AWS account IDs or personal email addresses.

## Layout

| Path | What it is |
| --- | --- |
| `src/` | React 19 + Vite + Tailwind + TanStack Query. Includes the landing page. `@/` means `src/` |
| `server/` | Fastify 5 + Drizzle + better-auth, with its own `package.json` |
| `server/src/db/` | `schema.ts`, `auth-schema.ts` and `migrations/` |
| `render.yaml` | Hosting on Render |
| `docs/DEPLOY.md` | Deploying, service setup and the go-live checklist |
| `docs/PIVOT_SETUP.md` | Local setup and a manual test script |
| `docs/TICKETS.md` | Past decisions and finished tickets. New tickets go on Trello (below) |

`README.md` and the other files in `docs/` mostly describe the original AI-only subscription product. Trust the code over them.

## Tickets and issues

Work is tracked on the [insurance analyzer Trello board](https://trello.com/b/pugOSCLm/insurance-analyzer), in the lists
**Backlog**, **In progress** and **Done**. If Trello isn't reachable, say so and list what needs adding.

- Check the board before planning work.
- Name cards `T<number> — <title>`, taking the next unused number from the board and `docs/TICKETS.md`. Include why it
  matters and how to tell it's done.
- Move a card to **In progress** when starting it, and to **Done** once it's merged to `master`.
- **Watch for problems while doing other work**: bugs, security gaps, missing tests, out-of-date docs. Add each one to
  **Backlog** without being asked, after checking it isn't already there, and mention it in your reply. Don't fix it
  unless it's part of the current task.
- Never put secrets or customer data on a card.

## Commands

```bash
npm run dev                      # web app on :5173
npm run build                    # type check and build the web app
npm run lint                     # has 3 old react-refresh errors; don't add more

cd server
npm run dev                      # API on :3001
npm test                         # vitest; in-memory Postgres, no real services
npm run type-check
npm run db:generate -- --name x  # write a migration after changing the schema
npm run db:migrate               # apply migrations to the database in server/.env
npm run admin:grant -- <email>   # make an existing account an admin

stripe listen --forward-to localhost:3001/api/stripe/webhook   # payments in local development
```

## Decisions to keep

**One app, one origin.** In production the server also serves the built web app. There was a separate Astro landing site;
it was removed on purpose because it broke navigation and sign-in.

**Cases** (`server/src/db/schema.ts`)
- A case is the center of the data: it holds the customer's answers, and has documents, reviews, calls and payments. New
  features that belong to a request hang off the case.
- A case has no stored status. It is worked out from its reviews and calls.
- A case can have several reviews, but the database allows only one open (pending, queued or in progress) at a time.
- Only the case has an owner. Reach its documents, reviews and calls through it.
- Staff pages and `/api/admin/reviews` are about one review, because that is what reviewers work on.
- Nobody is recorded as working on a review. The admin history calls whoever published version 1 its reviewer.
- `calls.status` is only about the payment. A call is completed once one of its `call_attempts` reached the customer, so a
  completed call still counts as paid. Paid calls stay in the queue's To do until then.
- Reviewers agree on a call's time by ordinary email, on purpose, then set it in the app. Customers see the time, but never
  who claimed the call, its attempts or the notes. Unclaiming removes the time.
- Only whoever claimed a call, or an admin, can change it (`server/src/utils/calls.ts`).
- Cases made from old policies have the policy's id, and calls made from old reviews have the review's id. Old links and
  open Stripe checkouts rely on that.

**Payments** (`server/src/utils/stripe.ts`)
- Stripe hosted Checkout, with prices sent inline. There are no Stripe products and no publishable key.
- `fulfillCheckoutSession` is the only place a payment changes app state. The webhook and the check after checkout both
  call it, so it must stay safe to run twice.
- Every payment is recorded. One that buys nothing (duplicate, cancelled review, wrong amount) emails the admins to refund it.
- Refund status is synced from Stripe, never assumed.

**Roles**: `customer`, `reviewer`, `admin`, stored in `user.role`.
- Reviewers handle the whole queue. Only admins refund and manage people.
- The role is read from the database on every request, so removing it takes effect immediately.
- Staff are invited from the People page. There is no admin email list in the settings: an account can
  be registered with a listed address before its owner does. Only the first admin needs `admin:grant`.
- Staff accounts are for work only. They're redirected from the customer pages, and customer routes that upload, request
  or pay use `requireCustomer`. Their own cases are kept for if the role is removed.
- Every `/api/admin` route must use `requireReviewer` or `requireAdmin`, and be listed in `access.test.ts`.

**Documents (S3)**
- Private bucket. Uploads go through the server, and downloads use presigned links that last 1 hour. No CORS rule is needed.
- File keys are made by the server. Every customer route checks who owns the case.
- Deleting a document permanently deletes its PDF but keeps the row, so a delivered review keeps its name. It is refused
  while a paid review is queued or in progress. Deleting the last one cancels an unpaid review.
- A case takes up to 10 documents for the same price, also after paying, until the review is delivered. The limit is in
  `server/src/utils/cases.ts` and `src/lib/documents.ts`.
- Reviewers ask for missing documents by ordinary email. The app doesn't track such requests, on purpose. Staff get one email
  per batch of documents added after payment.
- Get links from `getDocumentUrl`, which refuses deleted documents.

**Accounts**
- New-password rules live in `server/src/utils/password-rules.ts`, which the web app also imports for its checklist. They
  apply at sign-up and reset, never at sign-in.
- Password accounts must confirm their email before signing in. Google accounts don't need to.
- Opening the confirmation link doesn't sign in: the password is still asked for, so nobody ends up using an account that
  someone else registered with their address.
- The confirmation email has a short link, `/api/confirm/<id>`. It redirects to better-auth's own URL, which the
  `verification` table stores encrypted with the id (`confirmation-link.ts`).
- Emails that sign-up triggers are plain on purpose, because Gmail put the designed ones in spam.
- Resetting a password confirms the email and signs out every device.
- Google can't be linked to an unverified password account.

**Due dates** count business days, skipping weekends and US federal holidays (`business-days.ts`). They are a target for
reviewers, not a promise: customers are told "usually 3–5 business days" and never see the date.

**Rate limits** use `clientIp`. On Render it reads `CF-Connecting-IP`, because clients can fake `X-Forwarded-For`.
Confirmation, "you already have an account" and password reset emails are also limited per recipient: 1 a minute and 10 in
24 hours of each kind (`email-limits.ts`). A skipped email gets the usual response. Send new account emails through it.

## Database changes

1. Edit the schema, run `db:generate`, and read the SQL.
2. Run `db:migrate` locally and test. `migrations.test.ts` fails if a schema change has no migration.
3. Commit the schema and migration together.

- The old version keeps running while a migration is applied. Add things in one release; remove or rename them in a later one.
- Never edit a migration that has been applied, and never use `db:push` on a shared or live database.

## Deploying

- **Merging to `master` deploys to Render automatically.** Nothing runs the tests first, so run `npm test` in `server/`
  and `npm run build` before merging. Work on a branch and open a pull request.
- Render builds, runs `db:migrate`, then switches over. If the build or migration fails, the old version stays up.
- **`render.yaml` changes don't apply by themselves**, because blueprint auto-sync is off. After merging, run
  `render blueprints plan <id>`, read the changes, then `render blueprints approve <id>`. A sync can deploy an older
  commit, so check which commit is live afterwards.
- Secrets are set in the Render dashboard (`sync: false` in `render.yaml`), not in the repo.
- The Render workspace also holds unrelated services. Only touch the `insurance-*` ones.

| | Local | Live |
| --- | --- | --- |
| Database | Neon | Render Postgres |
| Files | development bucket, us-east-1 | production bucket, us-east-2 |
| AWS key | reaches only the development bucket | reaches only the production bucket |
| Stripe | test keys, `stripe listen` | test keys, for now, with its own webhook endpoint |

Each AWS key belongs to its own IAM user that can only read, add and delete files in its bucket. Create buckets with
`scripts/setup-s3.sh`. Accounts and data are not shared between local and live.

## Before real customers

- Live Stripe keys and webhook, and T19.
- Final disclaimer wording (`src/components/Disclaimer.tsx`).
- Restrict the Render database, which currently accepts connections from any address with the password.
- Delete test accounts and data.
