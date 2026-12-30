# Human-review pivot: setup and manual test

## 1. Environment (server/.env)

See `server/.env.example`. New or changed variables:

| Variable | Purpose |
| --- | --- |
| `STRIPE_SECRET_KEY` | Stripe API key (use `sk_test_...` while developing) |
| `STRIPE_WEBHOOK_SECRET` | Signing secret printed by `stripe listen` (local) or the dashboard endpoint (production) |
| `REVIEW_PRICE_CENTS` / `CALL_PRICE_CENTS` | Default 25000 / 10000 ($250 / $100). The site reads these through `GET /api/pricing` |
| `REVIEW_TURNAROUND_DAYS` | Default 5. Business days until each review is due (skips weekends and US federal holidays) |
| `CALL_BOOKING_URL` | Optional Calendly (or similar) link shown/emailed after the call add-on is bought |
| `FRONTEND_ORIGIN` | Used in Stripe redirect URLs and email links |
| `EMAIL_FROM` | Optional sender. Default `Vetted Coverage <onboarding@resend.dev>`; set only once the domain is verified in Resend |

No Stripe products need to be created: prices are sent inline with each Checkout Session. `VITE_STRIPE_PUBLISHABLE_KEY` is no longer
used (checkout is Stripe-hosted); the `@stripe/stripe-js` dependency can be removed with `npm uninstall @stripe/stripe-js`.

## 2. Database

From `server/`, run `npm run db:migrate`. For schema changes, see section 2 of `docs/DEPLOY.md`.

### Roles

Accounts are customers by default. Reviewers see the queue, write and deliver reviews. Admins can also refund and manage
people. To make the first admin, sign up in the app and confirm your email, then from `server/`:

```bash
npm run admin:grant -- you@example.com
```

It changes the database in `server/.env`. Everyone else is invited from **People** (`/admin/people`).

## 3. Run locally

```bash
# terminal 1
cd server && npm run dev
# terminal 2
npm run dev
# terminal 3 (forwards Stripe events to the local server; copy the whsec_... it prints into STRIPE_WEBHOOK_SECRET)
stripe listen --forward-to localhost:3001/api/stripe/webhook
```

## 4. Manual end-to-end test

1. Sign up as a normal customer, open the link in the confirmation email and sign in. Go to **Request a review**, upload a PDF, answer the questionnaire, continue to payment.
2. Pay with test card `4242 4242 4242 4242` (any future date, any CVC).
3. You land on `/reviews/:id`. Status should be **In queue** with a due date (payment is applied by the webhook or the
   post-checkout sync, whichever arrives first). A confirmation email is sent, and reviewers and admins get a "new review" email.
4. Sign in as a reviewer or admin. They land on the queue, and **Queue** is in the nav. Open the review, check the PDF link and the customer's answers,
   optionally click **Generate AI draft**, write the assessment, **Deliver to customer**.
5. As the customer, the review now shows the written assessment. Buy the **30-minute call**; after payment the booking link appears.
6. Re-test idempotency: `stripe events resend <evt_id>` for the checkout event. No duplicate payment row or emails should result.
7. Abandon test: start checkout and close the Stripe page. The review stays **Awaiting payment** with a "Pay" button.

## 5. Known limits / follow-ups

- Compliance wording is a placeholder (`src/components/Disclaimer.tsx`, marked `TODO(owner)`).
- Without `EMAIL_FROM`, emails are sent from `onboarding@resend.dev`, which only reaches the Resend account owner, so nobody else can confirm a password account. The live app sets it to an address on `vettedcoverage.com`.
- To put the live site on `vettedcoverage.com`, follow [Connect the domain](DEPLOY.md#connect-the-domain) (DNS and HTTPS
  first, then Google, `FRONTEND_ORIGIN` and `BETTER_AUTH_URL`, and Stripe), then
  [Send email from the domain](DEPLOY.md#send-email-from-the-domain) (verify in Resend, then set `EMAIL_FROM`).
- A policy uploaded but never paid for stays in the vault. There is no "attach review to existing policy" flow yet; the customer
  restarts from **Request a review**.
- Refunds/cancellations are handled in the Stripe dashboard; the app does not yet react to `charge.refunded` or set `cancelled`.
- Two paid sessions for the same review (double payment) are both recorded in `payments`, but only the first moves the review forward.
- `/api/policies` still exposes the old status values.
