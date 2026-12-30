import { useState, useEffect } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import { signIn, authClient } from "@/lib/auth-client";
import { CheckEmail } from "@/components/CheckEmail";
import { LegalConsent } from "@/components/LegalConsent";
import { useReturnPath } from "@/hooks/useReturnPath";
import { emailConfirmedUrl } from "@/lib/email-confirmation";
import { withReturnPath } from "@/lib/return-path";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertCircle, Eye, EyeOff, CheckCircle2 } from "lucide-react";

const signInSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

type SignInForm = z.infer<typeof signInSchema>;

export function SignIn() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { state } = useLocation();
  const returnPath = useReturnPath();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  // Check for success message from password reset
  useEffect(() => {
    if (searchParams.get("reset") === "success") {
      setSuccess("Your password has been reset successfully. Please sign in with your new password.");
      // Clear the query parameter
      navigate(withReturnPath("/signin", returnPath), { replace: true });
    }
  }, [searchParams, navigate, returnPath]);

  // The link in the confirmation email leads here, with an error if it didn't work
  useEffect(() => {
    if (!searchParams.get("confirmed")) return;
    if (searchParams.get("error")) {
      setError("This confirmation link has expired or isn't valid. Sign in with your password to get a new one.");
    } else {
      setSuccess("Your email is confirmed. Sign in with your password to continue.");
    }
    // Clear the query parameters
    navigate(withReturnPath("/signin", returnPath), { replace: true });
  }, [searchParams, navigate, returnPath]);

  // Google sign-in comes back here when it fails. An existing account is only linked once its email is verified.
  useEffect(() => {
    const googleError = searchParams.get("error");
    if (!googleError || searchParams.get("confirmed")) return;
    setError(
      /account.not.linked/.test(googleError)
        ? "An account with this email already exists. Sign in with its password. If you don't know it, use “Forgot password?” to set your own."
        : "Google sign-in didn't work. Please try again, or use your email and password."
    );
  }, [searchParams]);

  const form = useForm<SignInForm>({
    resolver: zodResolver(signInSchema),
    defaultValues: {
      email: state?.email ?? "", // filled in by an invitation
      password: "",
    },
  });

  const onSubmit = async (data: SignInForm) => {
    setError(null);
    setIsLoading(true);

    // No callbackURL: it would force a full page load. GuestRoute opens the return path once the session updates.
    const { error: signInError } = await signIn.email(
      {
        email: data.email,
        password: data.password,
      },
      {
        onRequest: () => {
          setIsLoading(true);
        },
        onSuccess: () => {
          setIsLoading(false);
        },
        onError: (ctx) => {
          if (ctx.error.code === "EMAIL_NOT_VERIFIED") return; // handled below
          setError(ctx.error.message || "Failed to sign in");
          setIsLoading(false);
        },
      }
    );

    // The password is right, but the email isn't confirmed: send a new link and say so
    if (signInError?.code === "EMAIL_NOT_VERIFIED") {
      const { error: sendError } = await authClient.sendVerificationEmail({
        email: data.email,
        callbackURL: emailConfirmedUrl(returnPath),
      });
      setIsLoading(false);
      if (sendError) setError("Your email isn't confirmed yet, and we couldn't send a new link. Please try again in a minute.");
      else setUnconfirmedEmail(data.email);
      return;
    }

    // Handle error if callbacks didn't
    if (signInError && !error) {
      setError(signInError.message || "Failed to sign in");
      setIsLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setIsGoogleLoading(true);

    try {
      // Use absolute URL with frontend origin so redirect goes to frontend, not backend
      const callbackURL = `${window.location.origin}${returnPath}`;
      await authClient.signIn.social(
        {
          provider: "google",
          callbackURL,
          errorCallbackURL: `${window.location.origin}${withReturnPath("/signin", returnPath)}`,
        },
        {
          onError: (err) => {
            setError(err.error.message);
            setIsGoogleLoading(false);
          },
        }
      );
      // Better Auth will handle the redirect automatically
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "Failed to sign in with Google";
      setError(errorMessage);
      setIsGoogleLoading(false);
    }
  };

  if (unconfirmedEmail) {
    return <CheckEmail email={unconfirmedEmail} returnPath={returnPath} onBack={() => setUnconfirmedEmail(null)} />;
  }

  return (
    <div className="flex items-center justify-center px-6 py-8" style={{ minHeight: "calc(100vh - 4rem)" }}>
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle className="text-3xl font-bold">Sign In</CardTitle>
          <CardDescription>Enter your credentials to access your account</CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              {success && (
                <Alert>
                  <CheckCircle2 className="h-4 w-4" />
                  <AlertDescription>{success}</AlertDescription>
                </Alert>
              )}
              {error && (
                <Alert variant="destructive">
                  <AlertCircle className="h-4 w-4" />
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Email</FormLabel>
                    <FormControl>
                      <Input type="email" placeholder="you@example.com" className="bg-background" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Password</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <Input
                          type={showPassword ? "text" : "password"}
                          placeholder="Enter your password"
                          {...field}
                          className="bg-background pr-10"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"
                          aria-label={showPassword ? "Hide password" : "Show password"}
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="text-right">
                <Link to={withReturnPath("/forgot-password", returnPath)} className="text-sm text-primary hover:underline">
                  Forgot password?
                </Link>
              </div>

              <Button type="submit" className="w-full" disabled={isLoading}>
                {isLoading ? "Signing in..." : "Sign In"}
              </Button>
            </form>
          </Form>

          <div className="relative my-6">
            <div className="relative flex justify-center text-xs uppercase">
              <span className=" px-2 text-muted-foreground">Or continue with</span>
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={handleGoogleSignIn}
            disabled={isGoogleLoading || isLoading}
          >
            {isGoogleLoading ? (
              "Signing in..."
            ) : (
              <>
                <svg className="mr-2 h-4 w-4" viewBox="0 0 24 24">
                  <path
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    fill="#4285F4"
                  />
                  <path
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    fill="#34A853"
                  />
                  <path
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    fill="#FBBC05"
                  />
                  <path
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    fill="#EA4335"
                  />
                </svg>
                Sign in with Google
              </>
            )}
          </Button>

          <div className="mt-4 text-center text-sm">
            <span className="text-muted-foreground">Don't have an account? </span>
            <Link to={withReturnPath("/signup", returnPath)} state={state} className="text-primary hover:underline">
              Sign up
            </Link>
          </div>
          <LegalConsent action="continuing" />
        </CardContent>
      </Card>
    </div>
  );
}
