import { Resend } from "resend";
import type { FastifyRequest } from "fastify";
import { appConfig } from "../config/index.js";
import type { StaffRole } from "../db/auth-schema.js";
import { getStaffEmails } from "./roles.js";

// Initialize Resend client
const resend = new Resend(appConfig.resend.apiKey);

// Get frontend origin from environment or default to Vite's default port
const frontendOrigin = process.env.FRONTEND_ORIGIN || "http://localhost:5173";

const SUPPORT_EMAIL = "support@vettedcoverage.com";

// Email color constants - matching the app's design system
// These match the CSS variables from src/index.css
const EMAIL_COLORS = {
  primary: "#b3191f", // the logo red
  primaryForeground: "#ffffff", // white text on primary
  background: "#ffffff", // white - clean main background
  foreground: "#241718", // near black - text
  card: "#fcf9f9", // very light - cards
  muted: "#f7f1f1", // muted backgrounds
  mutedForeground: "#685556", // medium for readable muted text
  border: "#eaddde", // light - borders
} as const;

// The site's typeface where the mail app has it or can load it, and a similar serif where it can't
const EMAIL_FONT = "'EB Garamond', Garamond, Georgia, serif";
const EMAIL_FONT_LINK = `<link href="https://fonts.googleapis.com/css2?family=EB+Garamond:wght@500;600;700&display=swap" rel="stylesheet">`;

// A PNG, because many mail apps don't show SVG. The alt text stands in when images are blocked.
const EMAIL_LOGO = `<img src="${frontendOrigin}/logo-white.png" alt="Vetted Coverage" width="216" height="30" style="display: block; margin: 0 auto 16px; border: 0; color: ${EMAIL_COLORS.primaryForeground};">`;

/**
 * Generate HTML email template for password reset
 */
function generatePasswordResetEmailHtml(displayName: string, resetUrl: string): string {
  // Anyone can sign up with another person's address, so the name must not be able to add markup or links
  const name = escapeHtml(displayName);
  const url = escapeHtml(resetUrl);
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        ${EMAIL_FONT_LINK}
        <title>Reset Your Password</title>
      </head>
      <body style="font-family: ${EMAIL_FONT}; font-weight: 500; font-size: 18px; line-height: 1.6; color: ${EMAIL_COLORS.foreground}; max-width: 600px; margin: 0 auto; padding: 20px; background-color: ${EMAIL_COLORS.background};">
        <div style="background: ${EMAIL_COLORS.primary}; padding: 30px; text-align: center; border-radius: 8px 8px 0 0;">
          ${EMAIL_LOGO}
          <h1 style="color: ${EMAIL_COLORS.primaryForeground}; margin: 0; font-size: 24px; font-weight: 600;">Reset Your Password</h1>
        </div>
        
        <div style="background: ${EMAIL_COLORS.card}; padding: 30px; border-radius: 0 0 8px 8px; border: 1px solid ${EMAIL_COLORS.border}; border-top: none;">
          <p style="font-size: 18px; margin-top: 0; color: ${EMAIL_COLORS.foreground}; line-height: 1.6;">Hi ${name},</p>
          
          <p style="font-size: 18px; color: ${EMAIL_COLORS.foreground}; line-height: 1.6;">
            We received a request to reset your password for your Vetted Coverage account. If you didn't make this request, you can safely ignore this email.
          </p>
          
          <p style="font-size: 18px; color: ${EMAIL_COLORS.foreground}; line-height: 1.6;">
            To reset your password, click the button below:
          </p>
          
          <div style="text-align: center; margin: 30px 0;">
            <a href="${url}"
               style="display: inline-block; background: ${EMAIL_COLORS.primary}; color: ${EMAIL_COLORS.primaryForeground}; padding: 12px 30px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 18px;">
              Reset Password
            </a>
          </div>
          
          <p style="font-size: 16px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 30px; padding-top: 20px; border-top: 1px solid ${EMAIL_COLORS.border}; line-height: 1.6;">
            This link will expire in 1 hour for security reasons. If you need to reset your password again, you can request a new link from the sign-in page.
          </p>
          
          <p style="font-size: 16px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 20px; line-height: 1.6;">
            If the button doesn't work, you can copy and paste this link into your browser:
          </p>
          
          <p style="font-size: 15px; color: ${EMAIL_COLORS.mutedForeground}; word-break: break-all; background: ${EMAIL_COLORS.muted}; padding: 10px; border-radius: 4px; margin: 10px 0;">
            ${url}
          </p>
          
          <p style="font-size: 16px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 20px; line-height: 1.6;">
            If you have any questions or concerns, feel free to reach out to our support team.
          </p>
          
          <p style="font-size: 16px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 20px; margin-bottom: 0; line-height: 1.6;">
            Best regards,<br>
            The Vetted Coverage Team
          </p>
        </div>
      </body>
    </html>
  `;
}

/**
 * Send password reset email
 */
export async function sendPasswordResetEmail(
  userEmail: string,
  userName: string | undefined,
  resetUrl: string
): Promise<void> {
  try {
    const displayName = userName || "there";

    const html = generatePasswordResetEmailHtml(displayName, resetUrl);

    const { data, error } = await resend.emails.send({
      from: appConfig.resend.from,
      to: [userEmail],
      subject: "Reset Your Password - Vetted Coverage",
      html,
    });

    if (error) {
      console.error("[Email] Failed to send password reset email", error);
      throw error;
    }

    console.log(`[Email] Password reset email sent successfully to ${userEmail}, Resend ID: ${data?.id}`);
  } catch (error) {
    console.error("[Email] Error sending password reset email", error);
    // Don't throw - Better-Auth will handle the error appropriately
  }
}

// ---------------------------------------------------------------------------
// Human review emails
// ---------------------------------------------------------------------------

/** Escape user-supplied text before interpolating into HTML. */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Shared layout for the review-related emails. `bodyHtml` must already be escaped / trusted. */
function renderEmailLayout(title: string, bodyHtml: string, cta?: { label: string; url: string }): string {
  const button = cta
    ? `<div style="text-align: center; margin: 30px 0;">
            <a href="${escapeHtml(cta.url)}" style="display: inline-block; background: ${EMAIL_COLORS.primary}; color: ${EMAIL_COLORS.primaryForeground}; padding: 12px 30px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 18px;">${escapeHtml(cta.label)}</a>
          </div>`
    : "";
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        ${EMAIL_FONT_LINK}
        <title>${escapeHtml(title)}</title>
      </head>
      <body style="font-family: ${EMAIL_FONT}; font-weight: 500; font-size: 18px; line-height: 1.6; color: ${EMAIL_COLORS.foreground}; max-width: 600px; margin: 0 auto; padding: 20px; background-color: ${EMAIL_COLORS.background};">
        <div style="background: ${EMAIL_COLORS.primary}; padding: 30px; text-align: center; border-radius: 8px 8px 0 0;">
          ${EMAIL_LOGO}
          <h1 style="color: ${EMAIL_COLORS.primaryForeground}; margin: 0; font-size: 24px; font-weight: 600;">${escapeHtml(title)}</h1>
        </div>
        <div style="background: ${EMAIL_COLORS.card}; padding: 30px; border-radius: 0 0 8px 8px; border: 1px solid ${EMAIL_COLORS.border}; border-top: none; font-size: 18px; line-height: 1.6;">
          ${bodyHtml}
          ${button}
          <p style="font-size: 16px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 30px; margin-bottom: 0;">
            Best regards,<br>The Vetted Coverage Team
          </p>
        </div>
      </body>
    </html>
  `;
}

/**
 * Best-effort send to one person: logs failures but never throws (email must not break payment/delivery flows).
 * Returns whether the email was accepted for sending.
 */
async function sendEmailSafely(
  to: string,
  subject: string,
  html: string,
  label: string,
  replyTo?: string
): Promise<boolean> {
  try {
    const { data, error } = await resend.emails.send({ from: appConfig.resend.from, to: [to], subject, html, replyTo });
    if (error) {
      console.error(`[Email] Failed to send ${label}`, error);
      return false;
    }
    console.log(`[Email] ${label} sent, Resend ID: ${data?.id}`);
    return true;
  } catch (error) {
    console.error(`[Email] Error sending ${label}`, error);
    return false;
  }
}

/** Plain layout for the emails that sign-up triggers: Gmail put the designed ones in spam. `bodyHtml` as above. */
function renderPlainEmail(title: string, bodyHtml: string): string {
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${escapeHtml(title)}</title>
      </head>
      <body style="font-family: Georgia, serif; font-size: 16px; line-height: 1.6; color: ${EMAIL_COLORS.foreground}; max-width: 600px; margin: 0 auto; padding: 20px;">
        <p style="font-size: 20px; margin-top: 0;"><strong>Vetted Coverage</strong></p>
        ${bodyHtml}
        <p>Questions? Reply to this email or write to ${SUPPORT_EMAIL}.</p>
        <p>The Vetted Coverage Team</p>
      </body>
    </html>
  `;
}

/** The link that confirms a new account's email address. */
export async function sendVerificationEmail(to: string, url: string): Promise<void> {
  const link = escapeHtml(url);
  const html = renderPlainEmail(
    "Confirm your email",
    `<p>Hello,</p>
        <p>Someone signed up at vettedcoverage.com with this email address. If it was you, open this link to confirm the
        address, then sign in with your password:</p>
        <p><a href="${link}">${link}</a></p>
        <p>The link works for 24 hours.</p>
        <p>If you didn't sign up, ignore this email and don't open the link.</p>
        <p>About us: you upload your insurance policy, and a real person reviews it and writes up what they find in plain
        English.</p>`
  );
  await sendEmailSafely(to, "Confirm your email for Vetted Coverage", html, "email confirmation", SUPPORT_EMAIL);
}

/** Sent instead of a confirmation link when someone signs up with an address that already has an account. */
export async function sendExistingAccountEmail(to: string): Promise<void> {
  const link = escapeHtml(`${frontendOrigin}/signin`);
  const html = renderPlainEmail(
    "You already have an account",
    `<p>Hello,</p>
        <p>Someone just tried to sign up at vettedcoverage.com with this email address, but it already has an account. If
        it was you, sign in instead:</p>
        <p><a href="${link}">${link}</a></p>
        <p>If you don't know the password, choose "Forgot password?" on that page to set your own.</p>
        <p>If it wasn't you, you can ignore this email. Nothing has changed.</p>`
  );
  await sendEmailSafely(to, "You already have an account - Vetted Coverage", html, "existing account email", SUPPORT_EMAIL);
}

/**
 * Emails everyone who currently has one of these roles. Each gets their own email, so they don't see each other's
 * addresses, and one that can't be delivered doesn't stop the rest.
 */
async function sendToStaff(roles: StaffRole[], subject: string, html: string, label: string): Promise<void> {
  try {
    const recipients = await getStaffEmails(roles);
    if (recipients.length === 0) console.warn(`[Email] Nobody to send ${label} to: no account is ${roles.join(" or ")}`);
    for (const recipient of recipients) await sendEmailSafely(recipient, subject, html, label);
  } catch (error) {
    console.error(`[Email] Error finding recipients for ${label}`, error);
  }
}

function formatDate(date: Date): string {
  return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
}

const staffLink = (reviewId?: string) => `${frontendOrigin}/admin/reviews${reviewId ? `/${reviewId}` : ""}`;

export interface CaseEmailContext {
  caseId: string;
  /** For links to the staff page, which is about one review. */
  reviewId?: string;
  policyName: string;
  customerName?: string | null;
  customerEmail: string;
}

/** Customer: payment received, review queued. */
export async function sendReviewReceivedEmail(ctx: CaseEmailContext): Promise<void> {
  const name = escapeHtml(ctx.customerName || "there");
  const html = renderEmailLayout(
    "We've received your policy",
    `<p style="margin-top: 0;">Hi ${name},</p>
     <p>Thanks for your payment. Your policy <strong>${escapeHtml(ctx.policyName)}</strong> is in our queue and a real
     insurance professional will review it personally.</p>
     <p>Your written review usually takes <strong>3–5 business days</strong>. If we need more information from you, it may take longer.
     We'll email you the moment it's ready, and you can also check progress any time in your account.</p>`,
    { label: "View your review", url: `${frontendOrigin}/cases/${ctx.caseId}` }
  );
  await sendEmailSafely(ctx.customerEmail, "We've received your policy for review", html, "review received email");
}

/** Customer: a delayed payment (e.g. a bank debit) didn't go through. */
export async function sendPaymentFailedEmail(ctx: CaseEmailContext): Promise<void> {
  const name = escapeHtml(ctx.customerName || "there");
  const html = renderEmailLayout(
    "Your payment didn't go through",
    `<p style="margin-top: 0;">Hi ${name},</p>
     <p>The payment for <strong>${escapeHtml(ctx.policyName)}</strong> was not completed by your bank or payment
     provider. Everything you sent us is saved, and you can pay again from your case page.</p>`,
    { label: "Try again", url: `${frontendOrigin}/cases/${ctx.caseId}` }
  );
  await sendEmailSafely(ctx.customerEmail, "Your payment didn't go through", html, "payment failed email");
}

/** Reviewers and admins: a new paid review is waiting. */
export async function sendNewReviewAdminEmail(
  ctx: CaseEmailContext & { dueAt: Date; phone?: string | null }
): Promise<void> {
  const html = renderEmailLayout(
    "New review in the queue",
    `<p style="margin-top: 0;">A new paid review is waiting.</p>
     <ul>
       <li><strong>Customer:</strong> ${escapeHtml(ctx.customerName || "(no name)")} &lt;${escapeHtml(ctx.customerEmail)}&gt;</li>
       <li><strong>Phone:</strong> ${escapeHtml(ctx.phone || "not provided")}</li>
       <li><strong>Policy:</strong> ${escapeHtml(ctx.policyName)}</li>
       <li><strong>Due:</strong> ${escapeHtml(formatDate(ctx.dueAt))}</li>
     </ul>`,
    { label: "Open in reviewer dashboard", url: staffLink(ctx.reviewId) }
  );
  await sendToStaff(["reviewer", "admin"], `New review: ${ctx.policyName}`, html, "new review admin email");
}

/** Reviewers and admins: the customer added to a case that is paid for. */
export async function sendDocumentsAddedEmail(ctx: CaseEmailContext): Promise<void> {
  const html = renderEmailLayout(
    "New documents on a case",
    `<p style="margin-top: 0;">${escapeHtml(ctx.customerName || ctx.customerEmail)} added documents to
     <strong>${escapeHtml(ctx.policyName)}</strong>. The review page marks the ones added after payment.</p>`,
    { label: "Open review", url: staffLink(ctx.reviewId) }
  );
  await sendToStaff(["reviewer", "admin"], `Documents added: ${ctx.policyName}`, html, "documents added email");
}

/** Customer: written review is ready. */
export async function sendReviewDeliveredEmail(ctx: CaseEmailContext): Promise<void> {
  const name = escapeHtml(ctx.customerName || "there");
  const html = renderEmailLayout(
    "Your policy review is ready",
    `<p style="margin-top: 0;">Hi ${name},</p>
     <p>Your written review of <strong>${escapeHtml(ctx.policyName)}</strong> is ready. It's stored in your account
     alongside your policy, so you can come back to it any time.</p>
     <p>Want to talk it through? You can add a <strong>30-minute call</strong> to go over the findings and ask questions
     directly from the same page.</p>`,
    { label: "Read your review", url: `${frontendOrigin}/cases/${ctx.caseId}` }
  );
  await sendEmailSafely(ctx.customerEmail, `Your policy review is ready: ${ctx.policyName}`, html, "review delivered email");
}

/** Customer: the delivered review was changed. */
export async function sendReviewUpdatedEmail(ctx: CaseEmailContext): Promise<void> {
  const html = renderEmailLayout(
    "Your review was updated",
    `<p style="margin-top: 0;">Hi ${escapeHtml(ctx.customerName || "there")},</p>
     <p>We've updated your written review of <strong>${escapeHtml(ctx.policyName)}</strong>. The latest version is in your
     account.</p>`,
    { label: "Read your review", url: `${frontendOrigin}/cases/${ctx.caseId}` }
  );
  await sendEmailSafely(ctx.customerEmail, `Your policy review was updated: ${ctx.policyName}`, html, "review updated email");
}

/** Customer (booking link) + heads-up to reviewers and admins after the call add-on is purchased. */
export async function sendCallPurchasedEmails(ctx: CaseEmailContext & { bookingUrl?: string }): Promise<void> {
  const name = escapeHtml(ctx.customerName || "there");
  const bookingParagraph = ctx.bookingUrl
    ? `<p>Pick a time that works for you using the button below.</p>`
    : `<p>We'll email you shortly to agree on a time that works for you. Once it's set, you'll also see it in your account.</p>`;
  const customerHtml = renderEmailLayout(
    "Your 30-minute call is paid for",
    `<p style="margin-top: 0;">Hi ${name},</p>
     <p>Thanks! We've received your payment for a 30-minute call to go over the review of
     <strong>${escapeHtml(ctx.policyName)}</strong>.</p>
     ${bookingParagraph}`,
    ctx.bookingUrl
      ? { label: "Schedule your call", url: ctx.bookingUrl }
      : { label: "View your review", url: `${frontendOrigin}/cases/${ctx.caseId}` }
  );
  const subject = ctx.bookingUrl ? "Schedule your 30-minute policy review call" : "Your 30-minute policy review call";
  await sendEmailSafely(ctx.customerEmail, subject, customerHtml, "call purchased email");

  const adminHtml = renderEmailLayout(
    "Call add-on purchased",
    `<p style="margin-top: 0;">${escapeHtml(ctx.customerName || ctx.customerEmail)} purchased the 30-minute call for
     <strong>${escapeHtml(ctx.policyName)}</strong>.</p>
     <p>To take it, claim the call on the review page, then email the customer at ${escapeHtml(ctx.customerEmail)} to agree
     on a time.</p>`,
    { label: "Open review", url: staffLink(ctx.reviewId) }
  );
  await sendToStaff(["reviewer", "admin"], `Call purchased: ${ctx.policyName}`, adminHtml, "call purchased admin email");
}

/** Internal alert to the admins: refunds, disputes and other things that need a human to look. */
export async function sendAdminAlertEmail(subject: string, message: string, reviewId?: string): Promise<void> {
  const html = renderEmailLayout(
    subject,
    `<p style="margin-top: 0;">${escapeHtml(message)}</p>`,
    reviewId ? { label: "Open in reviewer dashboard", url: staffLink(reviewId) } : undefined
  );
  await sendToStaff(["admin"], subject, html, "admin alert email");
}

/** Invited reviewer or admin: the link to accept. Returns whether it was sent, so the admin can pass the link on instead. */
export async function sendInvitationEmail(ctx: {
  email: string;
  role: StaffRole;
  link: string;
  expiresAt: Date;
}): Promise<boolean> {
  const role = ctx.role === "admin" ? "an admin" : "a reviewer";
  const html = renderEmailLayout(
    "You're invited",
    `<p style="margin-top: 0;">You've been invited to join Vetted Coverage as ${role}.</p>
     <p>Open the link below, then sign up or sign in with this email address (<strong>${escapeHtml(ctx.email)}</strong>).
     The link works once and expires on ${escapeHtml(formatDate(ctx.expiresAt))}.</p>
     <p>If you weren't expecting this, you can ignore this email.</p>`,
    { label: "View invitation", url: ctx.link }
  );
  return sendEmailSafely(ctx.email, "You're invited to Vetted Coverage", html, "invitation email");
}
