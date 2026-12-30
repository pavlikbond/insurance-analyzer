import { Link } from "react-router-dom";
import { ContactLink, LegalPage, type LegalSection } from "./LegalPage";

const SECTIONS: LegalSection[] = [
  {
    title: "The service",
    body: (
      <>
        <p>
          You upload an insurance policy and tell us about your situation, and a person writes a review of it. You can
          add a 30-minute call for an extra fee.
        </p>
        <p>
          Reviews and calls are for information only. They are not legal advice, and are not a guarantee of coverage, of
          any claim outcome or of savings. We are not your insurer, and a review doesn't change your policy. Confirm
          coverage decisions with your insurance carrier or agent.
        </p>
      </>
    ),
  },
  {
    title: "Your account",
    body: (
      <p>
        You must be at least 18. Give accurate information, keep your password safe and tell us if you think someone else
        is using your account. You are responsible for what happens under it.
      </p>
    ),
  },
  {
    title: "What you upload",
    body: (
      <p>
        Only upload policies that are yours or that you have permission to share. You keep ownership of them, and you let
        us store, copy and process them as needed to provide the service. Don't upload anything unlawful or harmful, or
        try to disrupt or get unauthorized access to the service.
      </p>
    ),
  },
  {
    title: "Prices, payment and refunds",
    body: (
      <>
        <p>
          The price is shown before you pay, and payments are processed by Stripe. Delivery times are estimates, not
          guarantees.
        </p>
        <p>
          If you are charged for something you don't receive, such as a duplicate payment or a cancelled review, we will
          refund it. For any other refund request, email <ContactLink />.
        </p>
      </>
    ),
  },
  {
    title: "Being contacted",
    body: (
      <p>
        When you request a review you agree that we may contact you about it by email or at the phone number you give.
      </p>
    ),
  },
  {
    title: "Using your review",
    body: (
      <p>
        Your review is for your own use. You may share it with your insurer, agent or advisors, but not resell it. The
        website and its content belong to Vetted Coverage.
      </p>
    ),
  },
  {
    title: "Liability",
    body: (
      <>
        <p>
          The service is provided "as is". To the extent the law allows, we disclaim implied warranties, and we are not
          liable for indirect or consequential losses, including denied or underpaid claims.
        </p>
        <p>
          Our total liability for a review or call is limited to what you paid for it. Some places don't allow these
          limits, so parts of them may not apply to you.
        </p>
      </>
    ),
  },
  {
    title: "Ending use and changes",
    body: (
      <p>
        You can stop using the service at any time. We may suspend accounts that break these terms. We may update the
        terms; the date above shows when, and the terms in force when you pay apply to that purchase.
      </p>
    ),
  },
  {
    title: "Contact",
    body: (
      <p>
        Email <ContactLink />. See also our{" "}
        <Link to="/privacy" className="text-primary hover:underline">
          Privacy Policy
        </Link>
        .
      </p>
    ),
  },
];

export function Terms() {
  return (
    <LegalPage
      title="Terms of Service"
      path="/terms"
      updated="December 29, 2026"
      intro="These terms apply when you use vettedcoverage.com. By creating an account or buying a review, you agree to them."
      sections={SECTIONS}
    />
  );
}
