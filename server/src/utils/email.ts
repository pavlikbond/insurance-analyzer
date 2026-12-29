import { Resend } from "resend";
import type { FastifyRequest } from "fastify";
import { appConfig } from "../config/index.js";
import type { StaffRole } from "../db/auth-schema.js";
import { getStaffEmails } from "./roles.js";

// Initialize Resend client
const resend = new Resend(appConfig.resend.apiKey);

// Get frontend origin from environment or default to Vite's default port
const frontendOrigin = process.env.FRONTEND_ORIGIN || "http://localhost:5173";

// Email color constants - matching the app's design system
// These match the CSS variables from src/index.css
const EMAIL_COLORS = {
  primary: "#ef443b", // AnyDesk red - primary color
  primaryForeground: "#ffffff", // white text on primary
  background: "#ffffff", // white - clean main background
  foreground: "#1a1a1a", // dark gray - text
  card: "#f8f9fa", // very light gray - cards
  muted: "#f3f4f6", // muted backgrounds
  mutedForeground: "#6b7280", // medium gray for readable muted text
  border: "#e5e7eb", // light gray - borders
} as const;

/**
 * Generate HTML email template for analysis completion notification
 */
function generateAnalysisCompleteEmailHtml(
  displayName: string,
  policyFileName: string,
  reportUrl: string,
  policyUrl: string
): string {
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Analysis Complete</title>
      </head>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: ${EMAIL_COLORS.foreground}; max-width: 600px; margin: 0 auto; padding: 20px; background-color: ${EMAIL_COLORS.background};">
        <div style="background: ${EMAIL_COLORS.primary}; padding: 30px; text-align: center; border-radius: 8px 8px 0 0;">
          <h1 style="color: ${EMAIL_COLORS.primaryForeground}; margin: 0; font-size: 24px; font-weight: 600;">Your Analysis is Ready!</h1>
        </div>
        
        <div style="background: ${EMAIL_COLORS.card}; padding: 30px; border-radius: 0 0 8px 8px; border: 1px solid ${EMAIL_COLORS.border}; border-top: none;">
          <p style="font-size: 16px; margin-top: 0; color: ${EMAIL_COLORS.foreground}; line-height: 1.6;">Hi ${displayName},</p>
          
          <p style="font-size: 16px; color: ${EMAIL_COLORS.foreground}; line-height: 1.6;">
            Great news! Your AI-powered analysis for <strong>${policyFileName}</strong> has been completed successfully.
          </p>
          
          <p style="font-size: 16px; color: ${EMAIL_COLORS.foreground}; line-height: 1.6;">
            The analysis includes a comprehensive breakdown of:
          </p>
          
          <ul style="font-size: 16px; padding-left: 20px; color: ${EMAIL_COLORS.foreground}; line-height: 1.8;">
            <li>Executive Summary</li>
            <li>Key Terms & Conditions</li>
            <li>Coverage Details</li>
            <li>Exclusions</li>
            <li>Premiums & Payment Information</li>
            <li>Potential Issues & Concerns</li>
            <li>Recommendations</li>
          </ul>
          
          <div style="text-align: center; margin: 30px 0;">
            <a href="${reportUrl}" 
               style="display: inline-block; background: ${EMAIL_COLORS.primary}; color: ${EMAIL_COLORS.primaryForeground}; padding: 12px 30px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 16px;">
              View Full Report
            </a>
          </div>
          
          <p style="font-size: 14px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 30px; padding-top: 20px; border-top: 1px solid ${EMAIL_COLORS.border}; line-height: 1.6;">
            You can also view the policy details <a href="${policyUrl}" style="color: ${EMAIL_COLORS.primary}; text-decoration: none; font-weight: 500;">here</a>.
          </p>
          
          <p style="font-size: 14px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 20px; line-height: 1.6;">
            If you have any questions, feel free to reach out to our support team.
          </p>
          
          <p style="font-size: 14px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 20px; margin-bottom: 0; line-height: 1.6;">
            Best regards,<br>
            The Insurance Analyzer Team
          </p>
        </div>
      </body>
    </html>
  `;
}

/**
 * Send email notification when analysis is complete
 */
export async function sendAnalysisCompleteEmail(
  userEmail: string,
  userName: string | undefined,
  policyFileName: string,
  analysisId: string,
  policyId: string,
  log: FastifyRequest["log"]
): Promise<void> {
  try {
    const reportUrl = `${frontendOrigin}/reports/${analysisId}`;
    const policyUrl = `${frontendOrigin}/policies/${policyId}`;
    const displayName = userName || "there";

    const html = generateAnalysisCompleteEmailHtml(displayName, policyFileName, reportUrl, policyUrl);

    const { data, error } = await resend.emails.send({
      from: "Insurance Analyzer <onboarding@resend.dev>", // TODO: Update with your verified domain
      to: [userEmail],
      subject: `Your insurance policy analysis is ready: ${policyFileName}`,
      html,
    });

    if (error) {
      log.error(error, "Failed to send analysis complete email");
      throw error;
    }

    log.info(`Analysis complete email sent successfully to ${userEmail}, Resend ID: ${data?.id}`);
  } catch (error) {
    log.error(error, "Error sending analysis complete email");
    // Don't throw - we don't want email failures to break the analysis flow
  }
}

/**
 * Generate HTML email template for password reset
 */
function generatePasswordResetEmailHtml(displayName: string, resetUrl: string): string {
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Reset Your Password</title>
      </head>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: ${EMAIL_COLORS.foreground}; max-width: 600px; margin: 0 auto; padding: 20px; background-color: ${EMAIL_COLORS.background};">
        <div style="background: ${EMAIL_COLORS.primary}; padding: 30px; text-align: center; border-radius: 8px 8px 0 0;">
          <h1 style="color: ${EMAIL_COLORS.primaryForeground}; margin: 0; font-size: 24px; font-weight: 600;">Reset Your Password</h1>
        </div>
        
        <div style="background: ${EMAIL_COLORS.card}; padding: 30px; border-radius: 0 0 8px 8px; border: 1px solid ${EMAIL_COLORS.border}; border-top: none;">
          <p style="font-size: 16px; margin-top: 0; color: ${EMAIL_COLORS.foreground}; line-height: 1.6;">Hi ${displayName},</p>
          
          <p style="font-size: 16px; color: ${EMAIL_COLORS.foreground}; line-height: 1.6;">
            We received a request to reset your password for your Insurance Analyzer account. If you didn't make this request, you can safely ignore this email.
          </p>
          
          <p style="font-size: 16px; color: ${EMAIL_COLORS.foreground}; line-height: 1.6;">
            To reset your password, click the button below:
          </p>
          
          <div style="text-align: center; margin: 30px 0;">
            <a href="${resetUrl}" 
               style="display: inline-block; background: ${EMAIL_COLORS.primary}; color: ${EMAIL_COLORS.primaryForeground}; padding: 12px 30px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 16px;">
              Reset Password
            </a>
          </div>
          
          <p style="font-size: 14px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 30px; padding-top: 20px; border-top: 1px solid ${EMAIL_COLORS.border}; line-height: 1.6;">
            This link will expire in 1 hour for security reasons. If you need to reset your password again, you can request a new link from the sign-in page.
          </p>
          
          <p style="font-size: 14px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 20px; line-height: 1.6;">
            If the button doesn't work, you can copy and paste this link into your browser:
          </p>
          
          <p style="font-size: 12px; color: ${EMAIL_COLORS.mutedForeground}; word-break: break-all; background: ${EMAIL_COLORS.muted}; padding: 10px; border-radius: 4px; margin: 10px 0;">
            ${resetUrl}
          </p>
          
          <p style="font-size: 14px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 20px; line-height: 1.6;">
            If you have any questions or concerns, feel free to reach out to our support team.
          </p>
          
          <p style="font-size: 14px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 20px; margin-bottom: 0; line-height: 1.6;">
            Best regards,<br>
            The Insurance Analyzer Team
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
      from: "Insurance Analyzer <onboarding@resend.dev>", // TODO: Update with your verified domain
      to: [userEmail],
      subject: "Reset Your Password - Insurance Analyzer",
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

const FROM_ADDRESS = "Insurance Analyzer <onboarding@resend.dev>"; // TODO: Update with your verified domain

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
            <a href="${escapeHtml(cta.url)}" style="display: inline-block; background: ${EMAIL_COLORS.primary}; color: ${EMAIL_COLORS.primaryForeground}; padding: 12px 30px; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 16px;">${escapeHtml(cta.label)}</a>
          </div>`
    : "";
  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>${escapeHtml(title)}</title>
      </head>
      <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; line-height: 1.6; color: ${EMAIL_COLORS.foreground}; max-width: 600px; margin: 0 auto; padding: 20px; background-color: ${EMAIL_COLORS.background};">
        <div style="background: ${EMAIL_COLORS.primary}; padding: 30px; text-align: center; border-radius: 8px 8px 0 0;">
          <h1 style="color: ${EMAIL_COLORS.primaryForeground}; margin: 0; font-size: 24px; font-weight: 600;">${escapeHtml(title)}</h1>
        </div>
        <div style="background: ${EMAIL_COLORS.card}; padding: 30px; border-radius: 0 0 8px 8px; border: 1px solid ${EMAIL_COLORS.border}; border-top: none; font-size: 16px; line-height: 1.6;">
          ${bodyHtml}
          ${button}
          <p style="font-size: 14px; color: ${EMAIL_COLORS.mutedForeground}; margin-top: 30px; margin-bottom: 0;">
            Best regards,<br>The Insurance Analyzer Team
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
async function sendEmailSafely(to: string, subject: string, html: string, label: string): Promise<boolean> {
  try {
    const { data, error } = await resend.emails.send({ from: FROM_ADDRESS, to: [to], subject, html });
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

export interface ReviewEmailContext {
  reviewId: string;
  policyName: string;
  customerName?: string | null;
  customerEmail: string;
}

/** Customer: payment received, review queued. */
export async function sendReviewReceivedEmail(ctx: ReviewEmailContext & { dueAt: Date }): Promise<void> {
  const name = escapeHtml(ctx.customerName || "there");
  const html = renderEmailLayout(
    "We've received your policy",
    `<p style="margin-top: 0;">Hi ${name},</p>
     <p>Thanks for your payment. Your policy <strong>${escapeHtml(ctx.policyName)}</strong> is in our queue and a real
     insurance professional will review it personally.</p>
     <p>You can expect your written review within <strong>3–5 business days</strong> (by ${escapeHtml(formatDate(ctx.dueAt))} at the latest).
     We'll email you the moment it's ready, and you can also check progress any time in your account.</p>`,
    { label: "View your review", url: `${frontendOrigin}/reviews/${ctx.reviewId}` }
  );
  await sendEmailSafely(ctx.customerEmail, "We've received your policy for review", html, "review received email");
}

/** Customer: a delayed payment (e.g. a bank debit) didn't go through. */
export async function sendPaymentFailedEmail(ctx: ReviewEmailContext): Promise<void> {
  const name = escapeHtml(ctx.customerName || "there");
  const html = renderEmailLayout(
    "Your payment didn't go through",
    `<p style="margin-top: 0;">Hi ${name},</p>
     <p>The payment for <strong>${escapeHtml(ctx.policyName)}</strong> was not completed by your bank or payment
     provider. Everything you sent us is saved, and you can pay again from your review page.</p>`,
    { label: "Try again", url: `${frontendOrigin}/reviews/${ctx.reviewId}` }
  );
  await sendEmailSafely(ctx.customerEmail, "Your payment didn't go through", html, "payment failed email");
}

/** Reviewers and admins: a new paid review is waiting. */
export async function sendNewReviewAdminEmail(
  ctx: ReviewEmailContext & { dueAt: Date; phone?: string | null }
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
    { label: "Open in reviewer dashboard", url: `${frontendOrigin}/admin/reviews/${ctx.reviewId}` }
  );
  await sendToStaff(["reviewer", "admin"], `New review: ${ctx.policyName}`, html, "new review admin email");
}

/** Customer: written review is ready. */
export async function sendReviewDeliveredEmail(ctx: ReviewEmailContext): Promise<void> {
  const name = escapeHtml(ctx.customerName || "there");
  const html = renderEmailLayout(
    "Your policy review is ready",
    `<p style="margin-top: 0;">Hi ${name},</p>
     <p>Your written review of <strong>${escapeHtml(ctx.policyName)}</strong> is ready. It's stored in your account
     alongside your policy, so you can come back to it any time.</p>
     <p>Want to talk it through? You can add a <strong>30-minute call</strong> to go over the findings and ask questions
     directly from the review page.</p>`,
    { label: "Read your review", url: `${frontendOrigin}/reviews/${ctx.reviewId}` }
  );
  await sendEmailSafely(ctx.customerEmail, `Your policy review is ready: ${ctx.policyName}`, html, "review delivered email");
}

/** Customer (booking link) + heads-up to reviewers and admins after the call add-on is purchased. */
export async function sendCallPurchasedEmails(ctx: ReviewEmailContext & { bookingUrl?: string }): Promise<void> {
  const name = escapeHtml(ctx.customerName || "there");
  const bookingParagraph = ctx.bookingUrl
    ? `<p>Pick a time that works for you using the button below.</p>`
    : `<p>We'll reach out shortly to schedule a time that works for you.</p>`;
  const customerHtml = renderEmailLayout(
    "Your 30-minute call is booked in",
    `<p style="margin-top: 0;">Hi ${name},</p>
     <p>Thanks! Your 30-minute call to go over the review of <strong>${escapeHtml(ctx.policyName)}</strong> is paid for.</p>
     ${bookingParagraph}`,
    ctx.bookingUrl
      ? { label: "Schedule your call", url: ctx.bookingUrl }
      : { label: "View your review", url: `${frontendOrigin}/reviews/${ctx.reviewId}` }
  );
  await sendEmailSafely(ctx.customerEmail, "Schedule your 30-minute policy review call", customerHtml, "call purchased email");

  const adminHtml = renderEmailLayout(
    "Call add-on purchased",
    `<p style="margin-top: 0;">${escapeHtml(ctx.customerName || ctx.customerEmail)} purchased the 30-minute call for
     <strong>${escapeHtml(ctx.policyName)}</strong>.</p>`,
    { label: "Open review", url: `${frontendOrigin}/admin/reviews/${ctx.reviewId}` }
  );
  await sendToStaff(["reviewer", "admin"], `Call purchased: ${ctx.policyName}`, adminHtml, "call purchased admin email");
}

/** Internal alert to the admins: refunds, disputes and other things that need a human to look. */
export async function sendAdminAlertEmail(subject: string, message: string, reviewId?: string): Promise<void> {
  const html = renderEmailLayout(
    subject,
    `<p style="margin-top: 0;">${escapeHtml(message)}</p>`,
    reviewId ? { label: "Open in reviewer dashboard", url: `${frontendOrigin}/admin/reviews/${reviewId}` } : undefined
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
    `<p style="margin-top: 0;">You've been invited to join Insurance Analyzer as ${role}.</p>
     <p>Open the link below, then sign up or sign in with this email address (<strong>${escapeHtml(ctx.email)}</strong>).
     The link works once and expires on ${escapeHtml(formatDate(ctx.expiresAt))}.</p>
     <p>If you weren't expecting this, you can ignore this email.</p>`,
    { label: "View invitation", url: ctx.link }
  );
  return sendEmailSafely(ctx.email, "You're invited to Insurance Analyzer", html, "invitation email");
}
