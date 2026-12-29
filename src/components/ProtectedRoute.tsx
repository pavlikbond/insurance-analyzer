import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { withReturnPath } from "@/lib/return-path";

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export function ProtectedRoute({ children }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading } = useAuth();
  const { pathname, search, hash } = useLocation();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  if (!isAuthenticated) {
    // Remember the requested page (e.g. a review link from an email) so sign-in can return to it
    return <Navigate to={withReturnPath("/signin", pathname + search + hash)} replace />;
  }

  return <>{children}</>;
}
