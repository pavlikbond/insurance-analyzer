import { config as loadEnv } from "dotenv";

loadEnv();

export const appConfig = {
  // Server
  port: parseInt(process.env.PORT || "3001", 10),
  nodeEnv: process.env.NODE_ENV || "development",
  apiUrl: process.env.API_URL || `http://localhost:${process.env.PORT || "3001"}`,

  // Database
  databaseUrl: process.env.DATABASE_URL!,

  // OpenAI
  openaiApiKey: process.env.OPENAI_API_KEY!,

  // AWS S3
  aws: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID!,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY!,
    region: process.env.AWS_REGION || "us-east-1",
    bucketName: process.env.S3_BUCKET_NAME!,
  },

  // Stripe
  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY!,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET!,
  },

  // Resend
  resend: {
    apiKey: process.env.RESEND_API_KEY!,
  },

  // Better Auth
  betterAuth: {
    secret: process.env.BETTER_AUTH_SECRET!,
    url: process.env.BETTER_AUTH_URL || `http://localhost:${process.env.PORT || "3001"}`,
  },

  // Frontend (used for Stripe redirect URLs and links in emails)
  frontendOrigin: process.env.FRONTEND_ORIGIN || "http://localhost:5173",

  // Pricing (USD cents)
  reviewPriceCents: parseInt(process.env.REVIEW_PRICE_CENTS || "25000", 10), // $250 policy review
  callPriceCents: parseInt(process.env.CALL_PRICE_CENTS || "10000", 10), // $100 30-minute call add-on

  // Reviewer / admin access: comma-separated list of emails
  adminEmails: (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean),

  // Where customers book their 30-minute call after purchasing it (e.g. a Calendly link)
  callBookingUrl: process.env.CALL_BOOKING_URL || "",

  // Promised turnaround, in days, used to compute a review's due date
  reviewTurnaroundDays: parseInt(process.env.REVIEW_TURNAROUND_DAYS || "5", 10),
};

export default appConfig;

// Validate required environment variables
const requiredEnvVars = [
  "DATABASE_URL",
  "OPENAI_API_KEY",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "S3_BUCKET_NAME",
  "STRIPE_SECRET_KEY",
  "RESEND_API_KEY",
  "BETTER_AUTH_SECRET",
];

if (!process.env.STRIPE_WEBHOOK_SECRET) {
  console.warn("[config] STRIPE_WEBHOOK_SECRET is not set: the Stripe webhook will reject all events.");
}
if (appConfig.adminEmails.length === 0) {
  console.warn("[config] ADMIN_EMAILS is not set: nobody will be able to access the reviewer dashboard.");
}

if (!process.env.STRIPE_WEBHOOK_SECRET) {
  console.warn("[config] STRIPE_WEBHOOK_SECRET is not set: the Stripe webhook will reject all events.");
}
if (appConfig.adminEmails.length === 0) {
  console.warn("[config] ADMIN_EMAILS is not set: nobody will be able to access the reviewer dashboard.");
}

for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    throw new Error(`Missing required environment variable: ${envVar}`);
  }
}

