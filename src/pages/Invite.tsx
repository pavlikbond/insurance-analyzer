import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { AlertCircle } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useAcceptInvitation, useInvitation } from "@/hooks/usePeople";
import { useUser } from "@/hooks/useUser";
import { authClient, signOut } from "@/lib/auth-client";
import { ApiRequestError } from "@/lib/api";
import { clearPendingInvite, getPendingInvite, savePendingInvite } from "@/lib/pending-invite";
import { withReturnPath } from "@/lib/return-path";
import { homePath, isStaff } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { StaffRole } from "@/types/people";

const ROLE_TEXT: Record<StaffRole, { name: string; can: string }> = {
  reviewer: { name: "a reviewer", can: "You'll be able to see customers' policies, and write and deliver their reviews." },
  admin: { name: "an admin", can: "You'll be able to handle reviews, issue refunds, and manage who has access." },
};

const PROBLEM_TITLES: Record<string, string> = {
  INVITATION_EXPIRED: "This invitation has expired",
  INVITATION_USED: "This invitation was already used",
  INVITATION_CANCELLED: "This invitation is no longer valid",
  NOT_FOUND: "This invitation link doesn't work",
};

function InviteCard({ title, description, children }: { title: string; description: string; children?: React.ReactNode }) {
  return (
    <div className="flex justify-center px-6 py-16">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <CardTitle className="text-2xl font-bold">
            <h1>{title}</h1>
          </CardTitle>
          <CardDescription className="break-words">{description}</CardDescription>
        </CardHeader>
        {children && <CardContent className="space-y-4">{children}</CardContent>}
      </Card>
    </div>
  );
}

/** /invite/:token stores the token and continues at /invite, which is also where people return after signing in. */
export function Invite() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();

  useEffect(() => {
    if (!token) return;
    savePendingInvite(token);
    navigate("/invite", { replace: true });
  }, [token, navigate]);

  return token ? null : <PendingInvite />;
}

function PendingInvite() {
  const [token] = useState(getPendingInvite);
  const { user, isLoading: isAuthLoading } = useAuth();
  const { data: profile } = useUser();
  const { data: invitation, error, isLoading, refetch } = useInvitation(token);

  if (!token) {
    return (
      <InviteCard
        title="Open your invitation link"
        description="Open the link from your invitation email again to continue. If you can't find it, ask the person who invited you for a new one."
      />
    );
  }
  if (isLoading || isAuthLoading) return <div className="py-16 text-center text-muted-foreground">Loading...</div>;

  if (error || !invitation) {
    const problem = error instanceof ApiRequestError ? PROBLEM_TITLES[error.code] : undefined;
    if (!problem) {
      return (
        <InviteCard title="We couldn't check your invitation" description={error?.message ?? "Please try again."}>
          <Button onClick={() => refetch()}>Try again</Button>
        </InviteCard>
      );
    }
    return (
      <InviteCard
        title={problem}
        description={
          error instanceof ApiRequestError && error.code === "INVITATION_USED"
            ? "If you accepted it, you already have access: just sign in. Otherwise, ask the person who invited you for a new link."
            : "Ask the person who invited you for a new link."
        }
      >
        <Link to={user ? homePath(profile?.role) : "/signin"} className={cn(buttonVariants({ variant: "outline" }))}>
          {!user ? "Sign in" : isStaff(profile?.role) ? "Go to queue" : "Go to dashboard"}
        </Link>
      </InviteCard>
    );
  }

  const role = ROLE_TEXT[invitation.role];
  const title = `You're invited to be ${role.name}`;

  if (!user) {
    return (
      <InviteCard title={title} description={`${role.can} Continue with ${invitation.email} to accept.`}>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link to={withReturnPath("/signup", "/invite")} state={{ email: invitation.email }} className={cn(buttonVariants())}>
            Create an account
          </Link>
          <Link
            to={withReturnPath("/signin", "/invite")}
            state={{ email: invitation.email }}
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            I already have an account
          </Link>
        </div>
      </InviteCard>
    );
  }

  if (user.email.toLowerCase() !== invitation.email) {
    return (
      <InviteCard
        title="You're signed in with another account"
        description={`This invitation is for ${invitation.email}, but you're signed in as ${user.email}.`}
      >
        <Button
          onClick={async () => {
            const { error } = await signOut();
            if (error) toast.error("Could not sign you out. Please try again.");
          }}
        >
          Sign out and continue
        </Button>
      </InviteCard>
    );
  }

  return (
    <InviteCard title={title} description={`${role.can} You're signed in as ${user.email}.`}>
      <AcceptForm token={token} userId={user.id} />
    </InviteCard>
  );
}

function AcceptForm({ token, userId }: { token: string; userId: string }) {
  const navigate = useNavigate();
  const accept = useAcceptInvitation();
  const [password, setPassword] = useState("");

  // Google-only accounts have no password to confirm. The server decides; this only picks which form to show.
  const { data: hasPassword = true, isLoading } = useQuery({
    queryKey: ["user", "has-password", userId],
    queryFn: async () => {
      const { data, error } = await authClient.listAccounts();
      if (error) throw new Error(error.message);
      return data.some((account) => account.providerId === "credential");
    },
    staleTime: 0,
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading...</p>;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    accept.mutate(
      { token, password: password || undefined },
      {
        onSuccess: () => {
          clearPendingInvite();
          toast.success("Invitation accepted");
          navigate("/admin/reviews", { replace: true });
        },
      }
    );
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {accept.error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{accept.error.message}</AlertDescription>
        </Alert>
      )}
      {hasPassword && (
        <div className="space-y-2">
          <Label htmlFor="password">Confirm your password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <p className="text-sm text-muted-foreground">
            Don't know it, or didn't set one? Sign out, use "Forgot password?" to set your own, then open your invitation
            link again.
          </p>
        </div>
      )}
      <Button type="submit" className="w-full" disabled={accept.isPending}>
        {accept.isPending ? "Accepting..." : "Accept invitation"}
      </Button>
      <p className="text-sm text-muted-foreground">
        Staff accounts are for work only: any policies and reviews of your own on this account are hidden while you have
        access. For your own policy, use a separate customer account.
      </p>
      <p className="text-sm text-muted-foreground">For security, this signs you out on your other devices.</p>
    </form>
  );
}
