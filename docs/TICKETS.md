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

---

# One app, working end to end — Tickets

**Status of this section: APPROVED by the owner.**

## Decision

- **One React app.** The landing page, sign-in, dashboard and reviews all live in `src/`. The separate Astro project in
  `site/` is removed. The server and its single-origin setup stay as they are.
- **Why not Astro with React inside it?** It works, but everything behind sign-in would still run as the same React app
  inside an Astro page. We would add a second framework and router to maintain, for the benefit of one page.
- **What we give up:** the landing page is no longer static HTML, so it loads a little slower and is weaker for crawlers
  that don't run JavaScript. T15 covers page titles and link previews. If search traffic becomes important, pre-render
  that one page later.

**Order:** T13 -> T14 -> T15 -> T16 -> T17 -> T18 -> T19 -> T20. T14 to T16 go in before PR #1 is merged.

## T13 — Bug: "Continue to payment" returns 500

**Status: DONE (the hand-run SQL files were removed; they are in git history)**

**Why:** the database never received the T1 changes, so queries failed with `column "intake_answers" does not exist`.
Nothing warned us, because migration 0000 is out of date and the T1 SQL has to be run by hand.

**Steps**
1. DONE: run `server/src/db/manual/0001_human_review_pivot.sql` against the development database.
2. DONE: replace the stale migrations with a fresh baseline that matches `schema.ts`, so `npm run db:migrate` builds a new
   database and applies later changes. Mark the baseline as already applied on the existing database.

**Acceptance:** submitting a policy opens the Stripe page; `db:migrate` on an empty database gives the same schema as
`schema.ts`, and on the existing database it changes nothing.

## T14 — Bring the landing page back into the React app

**Status: DONE**

**Steps**
1. Restore `src/pages/Home.tsx` from git (`16fd7a5`) at `/`, inside `LandingLayout`. Carry over any newer wording from
   `site/src/pages/index.astro`. Prices keep coming from `/api/pricing`.
2. Delete `RootRedirect.tsx`.
3. Make the main button go to `/upload` when signed in and `/signup` when signed out.

**Acceptance:** `localhost:5173` shows the landing page whether signed in or out; every button on it works.

## T15 — Remove the Astro site

**Status: DONE (no canonical link, `og:url`, `og:image` or sitemap: they need the final domain, see the go-live checklist in `docs/DEPLOY.md`)**

**Depends on:** T14

**Steps**
1. Delete `site/` and its entries in `.gitignore` and `eslint.config.js`.
2. Remove `insurance-site` from `render.yaml`, and `PUBLIC_APP_URL` / `SITE_URL` from `docs/DEPLOY.md`.
3. Move what is worth keeping into the app: favicon, `robots.txt`, FAQ structured data, and link-preview tags in
   `index.html`.

**Acceptance:** no references to `site/` or Astro remain; the root build passes; one web service in `render.yaml`.

## T16 — Fix navigation

**Status: DONE (checked in a browser against a stand-in API; real Google sign-in and a real return from Stripe are covered by T18)**

**Depends on:** T14

**Why:** signing out goes to `/signin`, and the logo and "Home" led back there too, so visitors could never reach the
landing page. Signing in always lands on the dashboard, even from a link to a specific review.

**Steps**
1. Signing out goes to `/`, from both headers and the mobile menu.
2. Logo: landing page when signed out, dashboard when signed in.
3. Use one header with signed-in and signed-out states instead of `Header` plus `LandingHeader`.
4. `ProtectedRoute` remembers the requested page and returns there after sign-in, including Google sign-in. Only accept
   paths inside the app. Email links to `/reviews/:id` depend on this.
5. Unknown URLs show a "page not found" screen instead of silently redirecting.

**Acceptance:** each of these works on desktop and mobile widths: sign out; logo signed in and out; open a review link
while signed out, then sign in; the browser Back button after sign-in and after returning from Stripe; a mistyped URL.

## T17 — One command to start everything

**Steps**
1. `npm run dev` at the root starts the app and the server together, with labelled output.
2. `npm run dev:stripe` does the same plus `stripe listen`.
3. Update `README.md` with first-time setup and these commands.

**Acceptance:** from a fresh clone, following the README leads to a working app with one terminal.

## T18 — Test the whole customer journey

**Depends on:** T13, T14, T16, T21 to T25

**Steps**
1. Sign up, upload a policy, pay with `4242 4242 4242 4242`, see "Payment received" and the review in the queue.
2. As the reviewer: write and deliver the review. As the customer: read it and buy the call.
3. Go back from the Stripe page without paying, then pay. Try a declined card (`4000 0000 0000 0002`).
4. Refund a review and check that it becomes cancelled.
5. Log anything confusing or broken as a new ticket.

**Acceptance:** all steps pass, with `200` for every event in `stripe listen` and the expected emails received.

## T19 — Stripe before launch

**Steps**
1. Upgrade the Stripe library from 17.x to the current major version, with the payment tests passing.
2. Switch to a restricted key (`rk_`) with only the permissions the server uses.

**Acceptance:** `npm test` in `server/` passes, and T18 steps 1 to 4 pass again with the restricted key.

## T20 — First deploy to Render (test mode)

**Depends on:** T13 to T18, T21 to T25, PR #1 merged

**Steps**
1. Validate `render.yaml`, create the blueprint, and have the owner review the plan and cost before approving it.
2. Set the real URLs, create the tables, create the Stripe endpoint with the events in `docs/DEPLOY.md`, and set its
   secret.
3. Add the Render address to Google sign-in.
4. Check in the logs that requests show the visitor's own address (T27), and that a faked `X-Forwarded-For` doesn't change it.

**Acceptance:** T18 passes on the Render URL.

---

# Admins, reviewers and invitations — Tickets

**Status of this section: APPROVED by the owner.**

## Decision

- **Roles:** customer (default), reviewer, admin. Admins can do everything reviewers can. Reviewers see the whole queue,
  write and deliver reviews. Only admins refund and manage people.
- **Invitations, not temporary passwords:** an admin enters an email and gets a link. The person signs up or in with their
  own password or Google and accepts. Links work once, only for that email, and expire after 7 days.
- **First admin:** a command run in `server/`. `ADMIN_EMAILS` is removed: sign-up doesn't verify emails, so anyone could
  register a listed address and get in.
- **Out of scope:** assigning reviews to one reviewer, and reviewer bios or photos shown to customers.

**Order:** T21 -> T22 -> T23 -> T24 -> T25, all before T18 and T20.

## T21 — Roles

**Status: DONE (the owner still has to run `admin:grant` for their own account)**

**Steps**
1. Add `role` to the user table (default `customer`), a role-change log, and an invitations table, as an idempotent,
   add-only SQL file in `server/src/db/manual/`. A client can never set its own role through sign-up or profile updates.
2. Replace `requireAdmin` with checks for "reviewer or admin" and "admin only", reading the role from the database on
   every request. Refunds become admin only.
3. Return the role from `GET /api/user/me`. Today it omits `isAdmin`, so the Reviewer menu can never appear.
4. Add `npm run admin:grant -- <email>` for an existing account. It logs the change.
5. Remove `ADMIN_EMAILS` from the code, `render.yaml`, `.env.example` and the docs, and document the command.

**Acceptance:** each role reaches exactly the routes it should; a revoked reviewer is refused on their next request.

## T22 — People and invitations API

**Status: DONE**

**Depends on:** T21

**Steps**
1. Admin only: list and search accounts, change a role, list invitations, invite, replace and cancel an invitation.
2. Invitee: look up an invitation by token, and accept it while signed in with the invited email.
3. Store only a hash of the token. Accepting is atomic, so a link can't be used twice.
4. Admins can't change their own role, and the last admin can't be removed, including by simultaneous requests.
5. Someone who registered the invited email beforehand must not keep access to the account once it becomes a reviewer.

**Acceptance:** all of the above enforced by the server, with clear error messages.

## T23 — Admin pages

**Status: DONE (checked in a browser against a throwaway database; real Google sign-in is covered by T18)**

**Depends on:** T22

**Steps**
1. `/admin/reviews` is the queue; `/admin` redirects there.
2. `/admin/people` (admins only): accounts with search and role changes, invitations with copy link, replace and cancel.
   Confirm before changing a role, and warn when the account's email is unverified.
3. `/invite/:token`: explains the invitation, leads through sign-up or sign-in and back, then accepts. Handles expired,
   used, cancelled and wrong-account cases.
4. Menus and buttons match the role; reviewers don't see refund buttons.

**Acceptance:** the whole invite journey works at desktop and mobile widths.

## T24 — Emails

**Status: DONE (checked with a stand-in for Resend; no real email was sent)**

**Depends on:** T21

**Steps**
1. New reviews and call purchases go to reviewers and admins. Refunds, disputes and payment problems go to admins only.
2. Add the invitation email. If sending fails, say so and offer the link to copy: Resend's test sender only delivers to
   the account owner until a domain is verified.

**Acceptance:** recipients come from current roles in the database; recipients don't see each other's addresses.

## T25 — Tests

**Status: DONE**

**Depends on:** T21 to T24

**Steps**
1. Every admin route against signed-out, customer, reviewer and admin.
2. Invitations: accept, expired, reused, cancelled, replaced, wrong email, simultaneous accepts.
3. Revoking, own role, last admin, setting a role through sign-up or profile update, and email recipients.

**Acceptance:** `npm test` in `server/` passes, including the existing payment tests.

---

# Before the first deploy — Tickets

## T26 — Due dates count business days

**Status: DONE**

**Why:** the site promises 3–5 business days, but the due date was 5 calendar days after payment.

**Steps**
1. Count business days in US Eastern time, skipping weekends and US federal holidays (including observed days). Reviews
   are due at 5 pm Eastern. The day of payment isn't counted.

**Acceptance:** a payment on Sunday 27 December 2026 is due Monday 4 January 2027. Existing reviews keep their date.

## T27 — Rate limits can't be dodged with a fake address

**Status: DONE (one check left for the first deploy, see T20)**

**Why:** the server believed the address in `X-Forwarded-For`, which any caller can set, so every limit, including the
one on sign-in attempts, could be avoided.

**Steps**
1. On Render, use `CF-Connecting-IP`, which is overwritten on every public request. Elsewhere, use the connection itself.
2. Use that address for API limits, sign-in limits, stored sessions and logs.

**Acceptance:** faking the header doesn't reset a limit, and one visitor's limit doesn't affect another.

---

# Reviewer experience — Tickets

**Status of this section: DONE.**

## T28 — A proper text editor for reviews

**Status: DONE (pasting from real Word and Google Docs files still needs a manual check)**

**Why:** reviewers write raw markdown today. They should format text the way they would in Word or Google Docs.

**Steps**
1. Replace the markdown box on the reviewer page with a formatting editor: headings, bold, italic, bullet and numbered
   lists, links, undo. Usual keyboard shortcuts work, and text pasted from Word or Google Docs keeps its basic formatting.
2. Keep storing markdown, so existing reviews, the customer page (`MarkdownContent`) and the PDF export keep working. Only
   offer formatting that all three can show.
3. "Insert into assessment" for the AI draft puts formatted text into the editor.
4. Warn before leaving the page with unsaved changes.
5. Remove the word "markdown" from the page. Keep a customer preview only if the editor doesn't already look the same.

**Acceptance:** a review with every supported format looks the same in the editor, on the customer page and in the PDF; a
review written before this change opens, saves and displays unchanged; usable at mobile width.

## T29 — Edit a review after it has been delivered

**Status: DONE (run `db:migrate`; row locks not tested on real Postgres)**

**Why:** the server and page already allow this, but every save changes what the customer sees immediately, without telling
them, and nothing records what changed. A delivered review can even be saved empty.

**Steps**
1. After delivery, show "Edit review". Changes stay a draft until the reviewer chooses "Publish update".
2. On publishing, offer "Email the customer about this update", on by default. Turn it off for typo fixes.
3. The customer sees "Updated on <date>" on the review.
4. Keep each published version with who published it and when. Admins and reviewers can view earlier versions.
5. The server refuses to publish an empty review. Internal notes stay editable at any time and are never published.

**Acceptance:** the customer never sees unpublished edits; publishing updates the page, the date and, if chosen, sends one
email; earlier versions can be viewed; an empty update is refused.

## T30 — Reviewers and admins land on their own workspace

**Status: DONE**

**Why:** staff see the customer menu (Dashboard, Policies, Reviews) and land on a dashboard asking them to request a
review. Their dashboard should be the review queue.

**Decision:** a staff account is for work only. Staff who want a review of their own policy use a separate customer account.

**Steps**
1. Menu for reviewers: Queue. For admins: Queue, People. Hide Dashboard, Policies and Reviews for both, on desktop and mobile.
2. Staff go to `/admin/reviews` after signing in, from the logo, from `/dashboard` and after accepting an invitation. A
   link they opened before signing in still wins.
3. Other customer pages (`/upload`, `/policies`, `/reviews`) send staff to the queue, and the landing page's main button
   says "Go to queue". The server refuses new uploads and reviews from staff accounts.
4. Someone promoted while they have policies or reviews of their own keeps that data. It reappears if their role is
   revoked. The People page mentions this before promoting such an account.
5. Avoid flashing the customer menu while the role is loading.

**Acceptance:** each role sees only its own menu and home page; an old email link to `/reviews/:id` opened by staff leads
to the queue; revoking a role brings the customer view and data back.

## T31 — Verify email addresses at sign-up

**Depends on:** a verified Resend domain (until then only the owner's address receives emails)

**Why:** anyone can register with someone else's email address and wait for that person to use the account.

**Steps**
1. Require a verified email before signing in with a password, and send the link on sign-up and on sign-in.
2. Google accounts and accepted invitations count as verified. Decide what to do with existing unverified accounts.
3. Check that signing in with Google can't join an unverified password account that someone else created.

**Acceptance:** an unverified account can't sign in or upload; resetting the password or using Google shuts out whoever
registered the address first.

---

# Found in review — Tickets

## T32 — Customers could still get the AI analysis

**Status: DONE**

**Why:** the UI was removed in T9, but the routes stayed. Any signed-in customer could generate and read a full AI report.

**Steps**
1. Delete the `/api/analyses` routes, `GET /api/policies/:id/analysis` and their email. The `analyses` table stays.

**Acceptance:** those routes return 404. The only AI route is the reviewer draft under `/api/admin`.

## T33 — Saving on the Settings page fails

**Why:** the page sends `PATCH /api/user/me`, but the server only has `GET`.

**Acceptance:** a customer can change their name and still sees it after reloading.

## T34 — Run the tests on pull requests

**Why:** merging to `master` deploys, and nothing runs the tests first.

**Acceptance:** each pull request runs the server tests and type check, and the web build.

## T35 — Privacy policy and terms pages

**Why:** the app collects policy PDFs, phone numbers and contact consent, and has neither page. Needed before real
customers; the owner has to approve the wording.

**Acceptance:** both pages are linked from the footer and the sign-up page.

## T36 — Cleanup

1. Split the web bundle (about 1 MB) so the landing page loads less.
2. Remove leftovers of the subscription product, such as the plan fields in `/api/user/me`.

## T37 — Policy dates show one day early

**Why:** a date such as 2026-01-01 is read as midnight UTC, so visitors in US time zones see December 31, 2025.

**Acceptance:** coverage dates show as entered in every time zone.

## T38 — The AI draft asks for tables, which reviews can't show

**Why:** the prompt in `ai-analysis.ts` asks for tables. They appear as `|` text in the draft panel, and become lists when
inserted into a review.

**Acceptance:** the draft uses only headings, text and lists.
