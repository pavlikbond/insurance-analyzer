# Deploying to Render (preprod)

Architecture: one Render web service plus Postgres, defined in `render.yaml`.

- `insurance-app` (web service): the Fastify API **and** the built React app (landing page included) on one origin.
- `insurance-db`: Render Postgres.

Preprod runs on the `*.onrender.com` URLs with Stripe **test** keys. No custom domain is needed yet.

## 1. First deploy
1. Render dashboard > New > Blueprint > pick this repo. Fill the prompted values (see the env table).
2. After the first deploy, copy the app URL (`https://insurance-app-xxxx.onrender.com`) and set
   `FRONTEND_ORIGIN` and `BETTER_AUTH_URL` to it on `insurance-app`, then redeploy.

The server refuses to start in production without `STRIPE_WEBHOOK_SECRET`, `FRONTEND_ORIGIN` and
`BETTER_AUTH_URL`, so set those three before the first successful boot.

Merges to `master` deploy automatically only if a GitHub account with access to this repo is connected to the service in
Render. Without that, deploy by hand: Render > `insurance-app` > Manual Deploy.

## 2. Database
Render runs `npm run db:migrate` before each new version goes live, so a new database gets its tables on the first
deploy. If a migration fails, the deploy stops and the old version stays up.

To change the database:

1. Edit `server/src/db/schema.ts` (or `auth-schema.ts`).
2. From `server/`: `npm run db:generate -- --name what-changed`, and read the SQL it writes to `src/db/migrations/`.
3. `npm run db:migrate` updates the database in `server/.env`. Test the app and run `npm test`.
4. Commit the schema and the migration together, and merge.

The old version keeps running while a migration is applied, so only add things in the same release as the code that needs
them. Remove or rename columns in a later release, once no running code uses them.

Don't use `db:push` on a shared or live database: it skips the migration history. Never edit a migration that has
already been applied; add another one.

### First admin
Sign up in the deployed app with your own email, then in Render > `insurance-app` > Shell:

    cd server && npm run admin:grant -- you@example.com

Reload the app: **Reviewer** and **People** appear in the menu. Invite everyone else from **People**. The command only
works for an existing account. Sign-up doesn't verify emails, so make sure the account is the one you just created.

## 3. S3
In AWS CloudShell (or anywhere the AWS CLI is logged in with rights to create buckets and users):

    bash setup-s3.sh <bucket-name> us-east-2

It creates a private, encrypted bucket and an IAM user limited to that bucket, then prints the four S3 env vars to
paste into Render. The access key is shown once.

## 4. Stripe (test mode)
1. Dashboard (test mode) > Developers > API keys: set `STRIPE_SECRET_KEY` (`sk_test_...`).
2. Developers > Webhooks > Add endpoint: `https://insurance-app-xxxx.onrender.com/api/stripe/webhook`. Events:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`,
   `checkout.session.async_payment_failed`, `charge.refunded`, `refund.updated`, `refund.failed`,
   `charge.dispute.created`.
3. Copy the endpoint's signing secret into `STRIPE_WEBHOOK_SECRET` and redeploy.

What each event does ("emails you" means every admin):
- completed / async_payment_succeeded: marks the review paid (queued) or the call paid, emails the customer, reviewers and admins.
- A payment that buys nothing (a duplicate, a cancelled review, a wrong amount) is recorded and emails you to refund it.
- async_payment_failed: emails the customer to pay again; the review stays "pending".
- expired: logged only; the review stays "pending" and the customer can pay again.
- charge.refunded / refund.updated: once the full refund has succeeded, marks the payment refunded; a review that is not yet delivered becomes "cancelled"; a refunded
  call add-on is cleared. Emails you.
- refund.failed: marks the payment as not refunded and emails you.
- charge.dispute.created: emails you. Respond to the dispute in the Stripe dashboard.

Admins can also refund from the reviewer page (buttons "Refund review fee" / "Refund call add-on").

## 5. Other env vars
- `OPENAI_API_KEY`: used only for the admin "Generate AI draft" button.
- `RESEND_API_KEY`: until a domain is verified, mail comes from `onboarding@resend.dev` and Resend only delivers
  to the account owner's address. Use that address for your admin account and your test customer. Invitations to anyone
  else won't arrive: copy the link from the People page instead. "Forgot password?" emails won't arrive either.
- Google sign-in: add `<app url>/api/auth/callback/google` as an authorized redirect URI, set `GOOGLE_CLIENT_ID/SECRET`.
- `CALL_BOOKING_URL`: e.g. a Calendly link, shown after a customer buys the call.

## 6. Preprod smoke test
Follow the 7 steps in `docs/PIVOT_SETUP.md` using the card `4242 4242 4242 4242`, against the Render URL.
Also check: refund from the reviewer page flips the review to Cancelled; resending a webhook in the Stripe dashboard
does not create a second payment or second email.

## Local vs prod notes
- Local dev is unchanged (`npm run dev` in the root and in `server/`; `stripe listen --forward-to localhost:3001/api/stripe/webhook`).
- The server is bundled with esbuild (`server/` `npm run build`). The old `tsc` output could not run under Node because
  of extensionless imports; `tsc --noEmit` still runs first as the type check.
- Render builds with `npm ci --include=dev` because TypeScript, Vite and esbuild are dev dependencies.

## Go-live checklist (later)
1. Buy the domain and point it at `insurance-app`; update `FRONTEND_ORIGIN`, `BETTER_AUTH_URL`
   and the Google redirect URI. Add `og:url`, `og:image` and a canonical link to `index.html`.
2. Verify the domain in Resend; change the sender in `server/src/utils/email.ts` from `onboarding@resend.dev`.
3. Stripe live mode: live secret key, a new live webhook endpoint with the same events, its new signing secret.
4. Replace the placeholder disclaimer (`src/components/Disclaimer.tsx`).
5. Delete test users and test reviews.
