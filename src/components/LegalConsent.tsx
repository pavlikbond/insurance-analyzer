import { Link } from "react-router-dom";

/** Shown wherever an account can be created, including with Google from the sign-in page. */
export function LegalConsent({ action }: { action: string }) {
  return (
    <p className="mt-4 text-center text-xs text-muted-foreground">
      By {action}, you agree to our{" "}
      <Link to="/terms" className="text-primary hover:underline">
        Terms of Service
      </Link>{" "}
      and{" "}
      <Link to="/privacy" className="text-primary hover:underline">
        Privacy Policy
      </Link>
      .
    </p>
  );
}
