import { ContactLink, LegalPage, type LegalSection } from "./LegalPage";

// Keep this in step with what the app really collects and which services receive it.
const SECTIONS: LegalSection[] = [
  {
    title: "What we collect",
    body: (
      <ul>
        <li>
          <strong>Account details:</strong> your name, email address and password (stored only as a hash). If you sign in
          with Google, we receive your name, email address and profile picture from Google.
        </li>
        <li>
          <strong>Policies:</strong> the PDF you upload, its file name, coverage dates and any description you add. A
          policy often contains your address, policy number and other personal details.
        </li>
        <li>
          <strong>Review requests:</strong> policy type, state, carrier, property details, claims history, your concerns,
          your phone number and your consent to be contacted.
        </li>
        <li>
          <strong>Payments:</strong> the amount, date and status. Card details go directly to Stripe; we never see or
          store your card number.
        </li>
        <li>
          <strong>Technical information:</strong> IP address, browser type and server logs, used to keep you signed in,
          prevent abuse and fix problems.
        </li>
      </ul>
    ),
  },
  {
    title: "How we use it",
    body: (
      <p>
        We use your information to write and deliver your review, arrange your call, take payments and refunds, send
        emails about your account and reviews, keep the service secure and meet our legal obligations. We do not sell
        your information or use it for advertising.
      </p>
    ),
  },
  {
    title: "Who can see it",
    body: (
      <>
        <p>Our reviewers and administrators can see your policy and review request so they can do the work.</p>
        <p>These companies process information for us:</p>
        <ul>
          <li>Render hosts the website and database.</li>
          <li>Amazon Web Services stores uploaded policy files.</li>
          <li>Stripe processes payments.</li>
          <li>Resend delivers our emails.</li>
          <li>Google provides sign-in, if you choose it.</li>
          <li>
            OpenAI: a reviewer may use it to prepare a first draft. It receives the text of your policy and the details
            about your property and situation from your request. A person writes your review, and you are never sent an
            AI draft.
          </li>
        </ul>
        <p>We may also disclose information when the law requires it, or as part of a sale or merger of the business.</p>
      </>
    ),
  },
  {
    title: "Cookies",
    body: (
      <p>
        We use a cookie to keep you signed in, and your browser's local storage to remember an invitation while you sign
        up. We don't use advertising or analytics cookies.
      </p>
    ),
  },
  {
    title: "How long we keep it",
    body: (
      <>
        <p>
          You can delete a policy from your account once no paid review of it is waiting or in progress. This permanently
          deletes the PDF. We keep the policy's basic record, any review we delivered and the payment records.
        </p>
        <p>We keep other account information while your account is open, and longer where the law requires it.</p>
      </>
    ),
  },
  {
    title: "Your choices",
    body: (
      <p>
        You can ask for a copy of your information, ask us to correct or delete it, or close your account by emailing{" "}
        <ContactLink />. Depending on where you live, you may have other legal rights. We may need to confirm it's you,
        and to keep some records the law requires.
      </p>
    ),
  },
  {
    title: "Security and children",
    body: (
      <p>
        We protect your information with encrypted connections, private file storage and restricted staff access, but no
        service is completely secure. Vetted Coverage is for adults, and we don't knowingly collect information from
        anyone under 18.
      </p>
    ),
  },
  {
    title: "Changes and contact",
    body: (
      <p>
        If we change this policy we will update the date above, and tell you about significant changes. Questions? Email{" "}
        <ContactLink />.
      </p>
    ),
  },
];

export function Privacy() {
  return (
    <LegalPage
      title="Privacy Policy"
      path="/privacy"
      updated="December 29, 2026"
      intro="This policy explains what Vetted Coverage collects when you use vettedcoverage.com, and what we do with it."
      sections={SECTIONS}
    />
  );
}
