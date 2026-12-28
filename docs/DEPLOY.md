# Deploying to Render (preprod)

Architecture: two Render services plus Postgres, defined in `render.yaml`.

- `insurance-app` (web service): the Fastify API **and** the built React app on one origin.
- `insurance-site` (static): the Astro marketing site in `site/`. Its buttons link to the app.
- `insurance-db`: Render Postgres.

Preprod runs on the `*.onrender.com` URLs with Stripe **test** keys. No custom domain is needed yet.

## 1. First deploy
1. Render dashboard > New > Blueprint > pick this repo. Fill the prompted values (see the env table).
2. After the first deploy, copy the app URL (`https://insurance-app-xxxx.onrender.com`) and set
   `FRONTEND_ORIGIN` and `BETTER_AUTH_URL` to it on `insurance-app`, then redeploy.
3. On `insurance-site` set `PUBLIC_APP_URL` to the same app URL and `SITE_URL` to the site's own URL.
   Optional: `PUBLIC_REVIEW_PRICE_CENTS`, `PUBLIC_CALL_PRICE_CENTS`, `PUBLIC_TURNAROUND_TEXT` (keep in line with the app).

The server refuses to start in production without `STRIPE_WEBHOOK_SECRET`, `ADMIN_EMAILS`, `FRONTEND_ORIGIN` and
`BETTER_AUTH_URL`, so set those four before the first successful boot.

## 2. Database
Render Postgres > Connections: copy the **External** database URL, then from `server/` on your machine:

    DATABASE_URL="<external url>?sslmode=require" npm run db:push

`db:push` builds the tables straight from `schema.ts` (the saved migration `0000` is stale, so don't use `db:migrate`).
This is a one-off for a fresh database. Do not point it at a database with real data without reading the diff it prints.

## 3. S3 (AWS CLI)
Logged in with the AWS CLI:

    scripts/setup-s3.sh <bucket-name> https://insurance-app-xxxx.onrender.com us-east-1

It creates a private, encrypted bucket and an IAM user limited to that bucket, then prints the four S3 env vars to
paste into Render. The access key is shown once.

## 4. Stripe (test mode)
1. Dashboard (test mode) > Developers > API keys: set `STRIPE_SECRET_KEY` (`sk_test_...`).
2. Developers > Webhooks > Add endpoint: `https://insurance-app-xxxx.onrender.com/api/stripe/webhook`. Events:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`,
   `checkout.session.async_payment_failed`, `charge.refunded`, `refund.updated`, `refund.failed`,
   `charge.dispute.created`.
3. Copy the endpoint's signing secret into `STRIPE_WEBHOOK_SECRET` and redeploy.

What each event does:
- completed / async_payment_succeeded: marks the review paid (queued) or the call paid, emails the customer and you.
- A payment that buys nothing (a duplicate, a cancelled review, a wrong amount) is recorded and emails you to refund it.
- async_payment_failed: emails the customer to pay again; the review stays "pending".
- expired: logged only; the review stays "pending" and the customer can pay again.
- charge.refunded / refund.updated: once the full refund has succeeded, marks the payment refunded; a review that is not yet delivered becomes "cancelled"; a refunded
  call add-on is cleared. Emails you.
- refund.failed: marks the payment as not refunded and emails you.
- charge.dispute.created: emails you. Respond to the dispute in the Stripe dashboard.

You can also refund from the reviewer page (buttons "Refund review fee" / "Refund call add-on").

## 5. Other env vars
- `ADMIN_EMAILS`: your email, comma-separated for more people.
- `OPENAI_API_KEY`: used only for the admin "Generate AI draft" button.
- `RESEND_API_KEY`: until a domain is verified, mail comes from `onboarding@resend.dev` and Resend only delivers
  to the account owner's address. Use that address for `ADMIN_EMAILS` and your test customer.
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
1. Buy the domain; point `app.` at `insurance-app` and the root at `insurance-site`; update `FRONTEND_ORIGIN`,
   `BETTER_AUTH_URL`, `PUBLIC_APP_URL`, `SITE_URL`, the S3 CORS origin and the Google redirect URI.
2. Verify the domain in Resend; change the sender in `server/src/utils/email.ts` from `onboarding@resend.dev`.
3. Stripe live mode: live secret key, a new live webhook endpoint with the same events, its new signing secret.
4. Replace the placeholder disclaimer (`src/components/Disclaimer.tsx` and `site/src/layouts/Base.astro`).
5. Delete test users and test reviews.
