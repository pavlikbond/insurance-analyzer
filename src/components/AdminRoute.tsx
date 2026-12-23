import { Navigate } from "react-router-dom";
import { useUser } from "@/hooks/useUser";

/** Only renders children for reviewers (emails in the server's ADMIN_EMAILS). Must be nested inside ProtectedRoute. */
export function AdminRoute({ children }: { children: React.ReactNode }) {
  const { data: user, isLoading } = useUser();

  if (isLoading) {
    return <div className="py-8 text-center text-muted-foreground">Loading...</div>;
  }
  if (!user?.isAdmin) {
    return <Navigate to="/dashboard" replace />;
  }
  return <>{children}</>;
}
