import { Navigate } from "react-router-dom";
import { useUser } from "@/hooks/useUser";

interface AdminRouteProps {
  children: React.ReactNode;
  /** Admins only, instead of reviewers and admins. */
  adminOnly?: boolean;
}

/** Only renders children for reviewers and admins; the server checks the role too. Must be nested inside ProtectedRoute. */
export function AdminRoute({ children, adminOnly }: AdminRouteProps) {
  const { data: user, isLoading } = useUser();

  if (isLoading) {
    return <div className="py-8 text-center text-muted-foreground">Loading...</div>;
  }
  if (user?.role !== "admin" && (adminOnly || user?.role !== "reviewer")) {
    return <Navigate to={user?.role === "reviewer" ? "/admin/reviews" : "/dashboard"} replace />;
  }
  return <>{children}</>;
}
