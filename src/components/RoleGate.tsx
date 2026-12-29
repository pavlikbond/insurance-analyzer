import { useUser } from "@/hooks/useUser";
import { Button } from "@/components/ui/button";
import type { Role } from "@/types/user";

/**
 * Waits for the signed-in person's role before rendering anything that depends on it, so nobody is shown, or redirected
 * to, the wrong side of the app. Must be nested inside ProtectedRoute.
 */
export function RoleGate({ children }: { children: (role: Role) => React.ReactNode }) {
  const { data: user, error, refetch } = useUser();

  if (user) return <>{children(user.role)}</>;
  if (error) {
    return (
      <div className="space-y-4 py-8 text-center">
        <p className="text-muted-foreground">We couldn't load your account.</p>
        <Button variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  return <div className="py-8 text-center text-muted-foreground">Loading...</div>;
}
