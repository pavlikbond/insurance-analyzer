import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send };
  },
}));
vi.mock("../db/index.js", () => import("./test-db.js"));

/** Loads the email module afresh, so it reads the current EMAIL_FROM, and returns the sender of each email. */
async function sendBothKinds() {
  vi.resetModules();
  const email = await import("../utils/email.js");
  // The password reset email is sent separately from the rest
  await email.sendPasswordResetEmail("customer@example.com", "Sam", "https://example.com/reset");
  await email.sendPaymentFailedEmail({ reviewId: "r1", policyName: "Home", customerEmail: "customer@example.com" });
  return send.mock.calls.map(([message]) => message.from);
}

describe("email sender", () => {
  beforeEach(() => {
    send.mockReset().mockResolvedValue({ data: { id: "test" }, error: null });
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uses Resend's test sender when EMAIL_FROM is not set", async () => {
    const sender = "Vetted Coverage <onboarding@resend.dev>";
    expect(await sendBothKinds()).toEqual([sender, sender]);
  });

  it("sends every email from EMAIL_FROM when it is set", async () => {
    const sender = "Vetted Coverage <reviews@example.com>";
    vi.stubEnv("EMAIL_FROM", sender);
    expect(await sendBothKinds()).toEqual([sender, sender]);
  });
});
