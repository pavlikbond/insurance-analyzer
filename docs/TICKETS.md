# Pivot: Human-Review-First Product — Tickets

## Product decisions (agreed)

- The product is a **human policy review** by an experienced reviewer. The AI is no longer user-facing.
- **Price:** $250 per policy review. **Add-on:** $100 for a 30-minute call to walk through the findings.
- **Turnaround:** 3–5 days (stored as `dueAt` = paid date + 5 days; UI says "3–5 business days").
- The site doubles as a **lead generator** (intake form captures contact + phone + consent) and a **vault**
  (PDFs and the written assessment stay available in the user's account).
- AI is kept only as an **admin-only draft generator** that pre-fills the reviewer's assessment. Users never see it.
- Compliance wording (licensing / what the reviewer may advise on) is **pending the owner**. Until then the site uses
  a neutral disclaimer: reviews are informational and are not legal advice or a guarantee of any claim outcome.
- Out of scope for now: subscriptions, plan tiers, comparisons, user-facing AI reports, calendar integration
  (the call is booked through an external booking link).

## Review lifecycle

`pending` (created, awaiting payment) -> `queued` (paid, waiting for reviewer) -> `in_progress` (reviewer opened it
and started working) -> `completed` (assessment delivered) | `cancelled`.
The $100 call add-on is tracked separately on the review (`callPaidAt`), purchasable once a review is delivered.

---

## T1 — Database: extend `human_reviews`, add enum values, generate migration

**Status: DONE (deviation: standalone idempotent SQL in `server/src/db/manual/` + `db:push` script, because migration 0000 is stale vs schema.ts)**

**Why:** the existing table only has status + notes. We need intake answers, the written assessment, payment
tracking and call add-on tracking.

**Steps**
1. In `server/src/db/schema.ts`, add enum value `queued` to `human_review_status` and `call_addon` to `payment_type`.
2. Add columns to `human_reviews`: `intakeAnswers jsonb`, `contactPhone varchar(50)`, `contactConsent boolean default false`,
   `assessment text` (user-facing markdown), `aiDraft text` (admin-only), `dueAt timestamp`, `paidAt timestamp`,
   `checkoutSessionId varchar(255)`, `callCheckoutSessionId varchar(255)`, `callPaidAt timestamp`.
   Keep `reviewerNotes` as the **internal** reviewer notes field. Make `contractId` the effective required link
   (still nullable in DB for backwards compatibility; the API always sets it).
3. Run `drizzle-kit generate` from `server/` to produce migration `0001_*`. Do not hand-edit generated SQL except to
   fix errors.
4. Document how to apply it (`npm run db:migrate` in `server/`).

**Acceptance:** `tsc --noEmit` passes; migration SQL only contains `ALTER TYPE ... ADD VALUE` and `ALTER TABLE ... ADD COLUMN`
(no destructive statements).

## T2 — Server config, pricing and env documentation

**Status: DONE**

**Steps**
1. `server/src/config/index.ts`: replace `humanReviewPriceCents` with `reviewPriceCents` (default 25000) and
   `callPriceCents` (default 10000); add `stripe.webhookSecret` (already present), `frontendOrigin`, `adminEmails` (parsed from
   comma-separated `ADMIN_EMAILS`, lower-cased), `callBookingUrl` (optional).
2. Add `server/.env.example` listing every variable with a comment.

**Acceptance:** server still boots with the same required env vars; new ones are optional except `STRIPE_WEBHOOK_SECRET`
which is only needed by the webhook route (warn at startup if missing).

## T3 — Admin identity: `isAdmin` + `requireAdmin`

**Status: DONE**

**Steps**
1. `server/src/middleware/auth.ts`: add `isAdminEmail(email)` and `requireAdmin(request, reply)` (authenticate, then 403
   `FORBIDDEN` if the email is not in `ADMIN_EMAILS`).
2. `GET /api/user/me` returns `isAdmin: boolean`; remove subscription fields.
3. Frontend: `User` type gets `isAdmin`; add `AdminRoute` component (redirects non-admins to `/dashboard`).

**Acceptance:** non-admin calling an admin endpoint gets 403; admin email gets through.

## T4 — Stripe: checkout + webhook + idempotent fulfillment

**Status: DONE (webhook signature + raw body verified by smoke test; full payment flow needs a Stripe test run, see PIVOT_SETUP.md)**

**Steps**
1. `server/src/utils/stripe.ts`: Stripe client; `createReviewCheckoutSession(review, user)` and
   `createCallCheckoutSession(review, user)` using inline `price_data` (USD, amounts from config), `mode: "payment"`,
   `customer_email`, `client_reference_id` = review id, `metadata: { reviewId, kind: "review" | "call" }`, success URL
   `/reviews/:id?checkout=success&session_id={CHECKOUT_SESSION_ID}`, cancel URL `/reviews/:id?checkout=cancelled`.
2. `fulfillCheckoutSession(session)` — **single idempotent function** used by both webhook and the success-page sync
   (per `stripe-plan.md`): verify `payment_status === "paid"`, insert `payments` row (unique on payment intent, so a
   second call is a no-op), then for `kind=review` set `status=queued`, `paidAt`, `dueAt = now + 5 days` (only if still
   `pending`) and send confirmation emails; for `kind=call` set `callPaidAt` and send call emails.
3. `server/src/routes/stripe-webhook.ts`: `POST /api/stripe/webhook`, registered in an encapsulated plugin with a raw
   Buffer JSON content-type parser so signature verification works. Handle `checkout.session.completed` and
   `checkout.session.async_payment_succeeded`; always return 200 for unrecognized events; return 400 on bad signature.
4. Register in `routes/index.ts`.

**Acceptance:** replaying the same webhook twice produces one payment row and one set of emails; bad signature -> 400.

## T5 — Reviews API (customer)

**Status: DONE (typechecked; DB/Stripe-backed paths not exercised against real services)**

`server/src/routes/reviews.ts`, all authenticated, all scoped to `userId`.

- `POST /api/reviews` `{ policyId, intake, contactPhone, contactConsent }` — validates with zod (property type, state,
  carrier optional, claims history, concerns, phone required, consent must be true); policy must belong to the user;
  rejects if the policy already has a non-cancelled review; creates review as `pending`; creates a Checkout Session;
  returns `{ reviewId, checkoutUrl }`.
- `GET /api/reviews` — list own reviews with policy name, status, dates, `callPaidAt`.
- `GET /api/reviews/:id` — detail incl. intake, `assessment` **only when `completed`**, presigned PDF URL, `dueAt`, call state, booking URL (only if call paid).
- `POST /api/reviews/:id/checkout` — (re)create a checkout session for a `pending` review (user abandoned payment).
- `POST /api/reviews/:id/call-checkout` — only when `completed` and not yet `callPaidAt`.
- `POST /api/reviews/:id/sync` — fetch the stored Checkout Session(s) from Stripe and run `fulfillCheckoutSession`
  (covers the user returning before the webhook arrives and local dev without the webhook).

**Acceptance:** a user cannot read or pay for another user's review; assessment text never leaks before delivery;
AI draft and internal reviewer notes are never returned by customer endpoints.

## T6 — Reviewer (admin) API + AI draft helper

**Status: DONE (typechecked; AI draft not run against OpenAI)**

**Steps**
1. Extract the OpenAI/S3/pdf-parse logic from `routes/analyses.ts` into `server/src/utils/ai-analysis.ts`
   (`runPolicyAnalysis(contract, context?)`); `analyses.ts` calls it (behaviour unchanged). The prompt gets an optional
   "customer context" block built from the intake answers.
2. `server/src/routes/admin-reviews.ts` (all behind `requireAdmin`):
   - `GET /api/admin/reviews?status=` — queue sorted by `dueAt`, showing customer name/email, policy, status, due date, call paid flag. Excludes `pending` (unpaid) by default.
   - `GET /api/admin/reviews/:id` — full detail: intake, phone, PDF presigned URL, AI draft, assessment, notes.
   - `PATCH /api/admin/reviews/:id` — save `assessment`, `reviewerNotes`; first save moves `queued` -> `in_progress`.
   - `POST /api/admin/reviews/:id/ai-draft` — generate and store `aiDraft` (does not touch `assessment`).
   - `POST /api/admin/reviews/:id/deliver` — requires non-empty `assessment`; sets `completed` + `completedAt`; emails the customer.

**Acceptance:** non-admins get 403; delivering with an empty assessment returns 400; AI failure returns a clean error and
leaves the review untouched.

## T7 — Emails

**Status: DONE**

Refactor `server/src/utils/email.ts` to add a shared layout helper + a small `sendEmail` wrapper (keep existing
password-reset and analysis emails working). New emails:
1. **Review received** (customer): payment confirmed, 3–5 business day expectation, link to review.
2. **New review** (admin, to `ADMIN_EMAILS`): customer, policy, due date, link to admin page.
3. **Review delivered** (customer): link to the written assessment, soft upsell for the $100 call.
4. **Call purchased** (customer: booking link; admin: heads-up).
All user-supplied text must be HTML-escaped.

## T8 — Frontend: request-a-review flow (replaces Upload)

**Status: DONE**

**Steps**
1. Rewrite `src/pages/Upload.tsx` as "Request a review": upload PDF + coverage dates (existing) + intake section
   (property type select, state, carrier, claims in last 5 years, specific concerns, phone, consent checkbox with
   plain-language lead-gen disclosure) + clear price/turnaround summary.
2. Submit = existing upload mutation, then `POST /reviews`, then `window.location.href = checkoutUrl`.
3. Hooks `src/hooks/useReviews.ts`, types `src/types/review.ts`.

**Acceptance:** form validates client side; failure after upload still leaves the policy in the vault and shows an error.

## T9 — Frontend: customer review pages + navigation cleanup

**Status: DONE**

**Steps**
1. `/reviews` list and `/reviews/:id` detail: status timeline, due date, "Pay now" for `pending`, post-checkout sync on
   `?checkout=success`, assessment rendered with the existing `MarkdownContent` once delivered, link to the stored PDF,
   $100 call upsell card (and booking link after purchase).
2. Header: Dashboard, Reviews, Policies (vault), plus Admin (admins only). Remove Billing and Reports.
3. Dashboard rewritten around reviews (CTA to request a review, list of active reviews).
4. Delete dead AI/subscription UI: `Billing`, `Reports`, `ReportDetail`, `HumanReviewUpsell`, `AnalysisDisplay`,
   `useBilling`, `useReport`, subscription hooks/types, and remove the "Get Report"/batch analysis from Policies and
   PolicyDetail (replace with "Request review" / link to existing review).
5. Update `StatusChip` for the new review statuses.

## T10 — Frontend: admin (reviewer) UI

**Status: DONE**

1. `/admin` — queue table (customer, policy, status, due, call paid), filter by status.
2. `/admin/reviews/:id` — left: intake answers, contact info, PDF link; right: assessment markdown editor (textarea
   with preview), internal notes, "Generate AI draft" (shows draft with "Insert into assessment" button), "Save", and
   "Deliver to customer" (confirm dialog).
3. Routes wrapped in `AdminRoute`.

## T11 — Landing page + legal copy

**Status: DONE**

1. Rewrite `Home.tsx` around the single offer: hero ("A real insurance professional reviews your policy"), how it
   works (upload -> short questionnaire -> written review in 3–5 business days -> optional 30-min call), pricing ($250 review,
   +$100 call), FAQ, disclaimer footer. Remove tiered pricing and AI claims.
2. Update `LandingHeader`/page titles/`index.html` title and meta description; rename product string in emails.
3. Neutral disclaimer component reused on the request form and review page. Marked `TODO(owner)` for licensing language.

## T12 — Verification

**Status: PARTIAL (see notes: 3 pre-existing auth type errors block `npm run build`; `vite build` passes)**

1. `tsc --noEmit` in `server/`; `npm run build` and `npm run lint` at the root — all clean.
2. Smoke-test the Stripe webhook handler's signature rejection locally and verify route registration.
3. Write a short `docs/PIVOT_SETUP.md`: env vars, running the migration, `stripe listen --forward-to
   localhost:3001/api/stripe/webhook`, setting `ADMIN_EMAILS`, test card, and the end-to-end manual test script.
4. Update this file with final status per ticket.
