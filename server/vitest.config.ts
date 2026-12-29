import { defineConfig } from "vitest/config";

// Dummy values only: tests never reach Stripe, email, S3 or a real database. dotenv does not override these.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    testTimeout: 20_000,
    hookTimeout: 40_000,
    env: {
      NODE_ENV: "test",
      DATABASE_URL: "postgres://unused",
      OPENAI_API_KEY: "test",
      AWS_ACCESS_KEY_ID: "test",
      AWS_SECRET_ACCESS_KEY: "test",
      S3_BUCKET_NAME: "test",
      STRIPE_SECRET_KEY: "sk_test_dummy",
      STRIPE_WEBHOOK_SECRET: "whsec_dummy",
      RESEND_API_KEY: "test",
      EMAIL_FROM: "", // so a value in server/.env can't change what the tests see
      BETTER_AUTH_SECRET: "test",
      GOOGLE_CLIENT_ID: "google-client",
      GOOGLE_CLIENT_SECRET: "test",
      REVIEW_PRICE_CENTS: "25000",
      CALL_PRICE_CENTS: "10000",
    },
  },
});
