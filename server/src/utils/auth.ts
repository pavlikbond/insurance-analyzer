import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "../db/index";
import { appConfig } from "../config/index";
import { sendPasswordResetEmail } from "./email.js";
import { CLIENT_IP_HEADER } from "./client-ip.js";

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
    sendResetPassword: async ({ user, url }) => {
      // This function is called by Better-Auth when a password reset is requested
      await sendPasswordResetEmail(user.email, user.name || undefined, url);
    },
    resetPasswordTokenExpiresIn: 3600, // Token expires in 1 hour (3600 seconds)
    // Sign out every device, so someone who knew the old password doesn't stay signed in
    revokeSessionsOnPasswordReset: true,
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
