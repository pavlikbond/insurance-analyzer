import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "../db/index";
import { appConfig } from "../config/index";
import { eq } from "drizzle-orm";
import { user as userTable } from "../db/auth-schema.js";
import { sendExistingAccountEmail, sendPasswordResetEmail, sendVerificationEmail } from "./email.js";
import { CLIENT_IP_HEADER } from "./client-ip.js";
import { shortenConfirmationUrl } from "./confirmation-link.js";
import { allowAccountEmail } from "./email-limits.js";

// Get frontend origin from environment or default to Vite's default port
const frontendOrigin = process.env.FRONTEND_ORIGIN || "http://localhost:5173";

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
  }),
  secret: appConfig.betterAuth.secret,
  baseURL: appConfig.betterAuth.url,
  // Trust the frontend origin - required for CORS/CSRF protection
  // This allows requests from the frontend to be accepted
  trustedOrigins: [frontendOrigin],
  emailAndPassword: {
    enabled: true,
    // Minimum password length - matches frontend validation
    minPasswordLength: 8,
    // Signing up gives no session. Google accounts aren't affected: Google has already verified the address.
    requireEmailVerification: true,
    // Sign-up answers the same whether or not the address has an account; only its mailbox is told
    onExistingUserSignUp: async ({ user }) => {
      if (await allowAccountEmail("existing-account", user.email)) await sendExistingAccountEmail(user.email);
    },
    sendResetPassword: async ({ user, url }) => {
      // This function is called by Better-Auth when a password reset is requested
      if (!(await allowAccountEmail("password-reset", user.email))) return;
      await sendPasswordResetEmail(user.email, user.name || undefined, url);
    },
    resetPasswordTokenExpiresIn: 3600, // Token expires in 1 hour (3600 seconds)
    // Sign out every device, so someone who knew the old password doesn't stay signed in
    revokeSessionsOnPasswordReset: true,
    // The reset link went to the mailbox, so using it proves the address is theirs
    onPasswordReset: async ({ user }) => {
      await db.update(userTable).set({ emailVerified: true }).where(eq(userTable.id, user.id));
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    // On sign-in the web app asks for the link itself, because only it knows which page to return to
    sendOnSignIn: false,
    // Someone else may have registered this address with a password they know. Asking for the password after the link
    // is opened means its owner can't end up using that account without noticing.
    autoSignInAfterVerification: false,
    expiresIn: 24 * 60 * 60, // 24 hours, also stated in the email
    sendVerificationEmail: async ({ user, url }) => {
      if (!(await allowAccountEmail("confirmation", user.email))) return;
      await sendVerificationEmail(user.email, await shortenConfirmationUrl(url));
    },
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
      // Trust email from Google OAuth (Google verifies emails)
      // This allows automatic account linking when email matches
      trustEmail: true,
    },
  },
  // Used for sign-in rate limits. authRoutes sets this header itself, so clients can't choose their address.
  advanced: {
    ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
  },
  // Enable account linking - allows linking multiple auth methods to same user
  account: {
    accountLinking: {
      enabled: true,
    },
  },
});
