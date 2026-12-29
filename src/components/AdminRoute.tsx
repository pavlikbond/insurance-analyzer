import { Navigate } from "react-router-dom";
import { RoleGate } from "@/components/RoleGate";
import { homePath, isStaff } from "@/lib/roles";

interface AdminRouteProps {
  children: React.ReactNode;
  /** Admins only, instead of reviewers and admins. */
  adminOnly?: boolean;
}

/** Only renders children for reviewers and admins; the server checks the role too. Must be nested inside ProtectedRoute. */
export function AdminRoute({ children, adminOnly }: AdminRouteProps) {
  return (
    <RoleGate>
      {(role) => (isStaff(role) && (!adminOnly || role === "admin") ? children : <Navigate to={homePath(role)} replace />)}
    </RoleGate>
  );
}
