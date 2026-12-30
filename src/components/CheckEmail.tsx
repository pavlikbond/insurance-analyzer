import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, MailSearch } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { emailConfirmedUrl } from "@/lib/email-confirmation";

// The server sends one address at most one of these emails a minute (server/src/utils/email-limits.ts)
const RESEND_WAIT_MS = 60_000;

interface CheckEmailProps {
  email: string;
  returnPath: string;
  onBack: () => void;
}

/** Shown after signing up, and when signing in to an account whose email isn't confirmed yet. */
export function CheckEmail({ email, returnPath, onBack }: CheckEmailProps) {
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  // An email was sent just before this screen opened, so the wait starts right away
  const [resendAt, setResendAt] = useState(() => Date.now() + RESEND_WAIT_MS);
  const [now, setNow] = useState(() => Date.now());
  const secondsLeft = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const waiting = secondsLeft > 0;

  // Measured against the clock, because browsers slow down timers in background tabs
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  const handleResend = async () => {
    setError(null);
    setStatus("sending");
    const { error: sendError } = await authClient.sendVerificationEmail({
      email,
      callbackURL: emailConfirmedUrl(returnPath),
    });
    setStatus(sendError ? "idle" : "sent");
    if (!sendError) {
      setNow(Date.now());
      setResendAt(Date.now() + RESEND_WAIT_MS);
    } else {
      setError(
        sendError.status === 429
          ? "You've asked for several emails. Please wait a minute and try again."
          : "We couldn't send the email. Please try again."
      );
    }
  };

  return (
    <div className="flex items-center justify-center px-6 py-8" style={{ minHeight: "calc(100vh - 4rem)" }}>
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle className="text-3xl font-bold">Check your email</CardTitle>
          <CardDescription className="wrap-anywhere">
            We sent an email to <strong>{email}</strong>. Open the link in it to continue, then sign in with your password.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {status === "sent" && (
            <Alert>
              <CheckCircle2 className="h-4 w-4" />
              <AlertDescription>
                If this address still needs confirming, use the link in our latest confirmation email. We limit how many
                we send, so a new one may not come every time.
              </AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Alert className="border-primary [&>svg]:text-primary">
            <MailSearch />
            <AlertTitle className="line-clamp-none text-base font-semibold">Can't find it? Check your spam folder</AlertTitle>
            <AlertDescription className="text-foreground">
              <p>
                Look for an email from <strong className="wrap-anywhere">reviews@vettedcoverage.com</strong>. If it's in spam,
                mark it as "not spam" so you don't miss our next ones.
              </p>
            </AlertDescription>
          </Alert>
          <Button variant="outline" className="w-full" onClick={handleResend} disabled={status === "sending" || waiting}>
            {status === "sending" ? "Sending..." : waiting ? `Resend in ${secondsLeft}s` : "Resend email"}
          </Button>
          <Button variant="link" className="w-full" onClick={onBack}>
            Use a different email
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
