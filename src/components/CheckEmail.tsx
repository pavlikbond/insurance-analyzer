import { useState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { emailConfirmedUrl } from "@/lib/email-confirmation";

interface CheckEmailProps {
  email: string;
  returnPath: string;
  onBack: () => void;
}

/** Shown after signing up, and when signing in to an account whose email isn't confirmed yet. */
export function CheckEmail({ email, returnPath, onBack }: CheckEmailProps) {
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  const handleResend = async () => {
    setError(null);
    setStatus("sending");
    const { error: sendError } = await authClient.sendVerificationEmail({
      email,
      callbackURL: emailConfirmedUrl(returnPath),
    });
    setStatus(sendError ? "idle" : "sent");
    if (sendError) {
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
          <CardDescription className="break-words">
            We sent an email to <strong>{email}</strong>. Open the link in it to continue, then sign in with your password.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {status === "sent" && (
            <Alert>
              <CheckCircle2 className="h-4 w-4" />
              <AlertDescription>If this address still needs confirming, a new link is on its way.</AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <p className="text-sm text-muted-foreground">Can't find it? Check your spam folder, or send it again.</p>
          <Button variant="outline" className="w-full" onClick={handleResend} disabled={status === "sending"}>
            {status === "sending" ? "Sending..." : "Resend email"}
          </Button>
          <Button variant="link" className="w-full" onClick={onBack}>
            Use a different email
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
