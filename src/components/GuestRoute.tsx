import { Navigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useReturnPath } from "@/hooks/useReturnPath";

interface GuestRouteProps {
  children: React.ReactNode;
}

/**
 * Route guard for guest-only pages (sign in, sign up, etc.)
 * Redirects authenticated users to the page they asked for, or the dashboard. This is also what moves people on
 * after they sign in or sign up: the session updates, and this redirect replaces the auth page in the history.
 */
export function GuestRoute({ children }: GuestRouteProps) {
  const { isAuthenticated, isLoading } = useAuth();
  const returnPath = useReturnPath();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (isAuthenticated) {
    return <Navigate to={returnPath} replace />;
  }

  return <>{children}</>;
}
