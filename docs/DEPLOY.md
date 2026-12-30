# Deploying to Render (preprod)

Architecture: one Render web service plus Postgres, defined in `render.yaml`.

- `insurance-app` (web service): the Fastify API **and** the built React app (landing page included) on one origin.
- `insurance-db`: Render Postgres.

Preprod runs on the `*.onrender.com` URLs with Stripe **test** keys. The domain is `vettedcoverage.com`; see
[Connect the domain](#connect-the-domain) to move onto it.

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
Sign up in the deployed app with your own email, confirm it with the link you receive, then in Render > `insurance-app` > Shell:

    cd server && npm run admin:grant -- you@example.com

Reload the app: **Reviewer** and **People** appear in the menu. Invite everyone else from **People**. The command only
works for an existing account. Make sure the account is the one you just created.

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
- `EMAIL_FROM`: optional sender of every email. Unset, mail comes from `Vetted Coverage <onboarding@resend.dev>`.
  Set it only after [verifying the domain](#send-email-from-the-domain).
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

## Connect the domain

Do these in order. `FRONTEND_ORIGIN` and `BETTER_AUTH_URL` change only once the domain loads over HTTPS: sign-in,
Stripe redirects and email links and images all use them.

1. Render > `insurance-app` > Settings > Custom Domains: add `vettedcoverage.com`. Render adds
   `www.vettedcoverage.com` too and redirects it to the apex.
2. At the DNS provider, add the records Render shows
   ([Render's guide](https://render.com/docs/configure-other-dns)):
   - apex: `ANAME` or `ALIAS` (or a flattened `CNAME`) to the service's `onrender.com` host name; if the provider has
     neither, an `A` record to the address Render gives (`216.24.57.1`)
   - `www`: `CNAME` to the same `onrender.com` host name
   - remove any `AAAA` records, and any parking or forwarding records the registrar added
3. Verify the domain in Render and wait for the certificate. Check that `https://vettedcoverage.com/health` answers and
   `https://www.vettedcoverage.com` redirects to the apex.
4. Google Cloud console > Google Auth Platform:
   - Clients > the OAuth client: **add** the redirect URI `https://vettedcoverage.com/api/auth/callback/google` (and
     the JavaScript origin `https://vettedcoverage.com`, if origins are listed). Keep the old ones for now.
   - Branding: app name `Vetted Coverage`, home page `https://vettedcoverage.com/`, authorized domain
     `vettedcoverage.com`. Verify ownership of the domain in Google Search Console with an account that owns or edits
     the Cloud project.
   - [Brand verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification),
     needed to show the name and logo on the consent screen, also needs a privacy policy page on the domain, linked from
     the home page: `https://vettedcoverage.com/privacy` (terms are at `/terms`).
5. Render > `insurance-app` > Environment: set `FRONTEND_ORIGIN` and `BETTER_AUTH_URL` to
   `https://vettedcoverage.com` (no trailing slash), and redeploy. Signing in on the `onrender.com` address stops
   working, and everyone signs in again on the new one.
6. Stripe (test mode, where the current keys are):
   - Developers > Webhooks: either edit the existing endpoint's URL to
     `https://vettedcoverage.com/api/stripe/webhook`, or add a new endpoint with the same events. Each endpoint has its
     own signing secret. A new endpoint therefore means putting its secret in `STRIPE_WEBHOOK_SECRET` and redeploying,
     then deleting the old one (while both exist, the new one's deliveries fail until the secret is changed, and Stripe
     retries them). When editing, reveal the secret and check it still matches Render.
   - Settings > Business: set the public business name to `Vetted Coverage`. Checkout and receipts show it.
7. Test sign-in with a password and with Google, then a test payment, and check the webhook delivery succeeded.
8. Optional: turn off the `onrender.com` address (Custom Domains > Render Subdomain). Do this only after step 6, or
   webhooks sent to the old address are lost. Images in emails already sent from that address stop loading.

## Send email from the domain

1. Resend > Domains > Add domain: `vettedcoverage.com` (Resend recommends a subdomain, which keeps its sending
   reputation separate; if you use one, use it in the address below too).
2. At the DNS provider, add the records on the domain's **Records** tab exactly as shown. Add a DMARC record too once it
   verifies.
3. Wait until Resend shows **Verified** (often within 15 minutes; DNS can take up to 72 hours).
4. Only then, in Render > `insurance-app` > Environment, add `EMAIL_FROM`, without quotes, for example
   `Vetted Coverage <reviews@vettedcoverage.com>`, and redeploy. Render doesn't prompt for a new `sync: false` variable
   on an existing service, so add it by hand.
5. Send a "Forgot password?" email to an address that isn't the Resend account owner's.

Sending doesn't create a mailbox. Set up mail for the sender address if customers should be able to reply.

## Go-live checklist (later)
1. [Connect the domain](#connect-the-domain).
2. [Send email from the domain](#send-email-from-the-domain).
3. Stripe live mode: live secret key, a new live webhook endpoint at `https://vettedcoverage.com/api/stripe/webhook`
   with the same events, and its new signing secret.
4. Replace the placeholder disclaimer (`src/components/Disclaimer.tsx`).
5. Delete test users and test reviews.
