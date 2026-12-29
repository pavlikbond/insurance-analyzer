import { Navigate, Outlet } from "react-router-dom";
import { RoleGate } from "@/components/RoleGate";
import { homePath, isStaff } from "@/lib/roles";

/** Customer pages. Sends reviewers and admins to the queue; the server refuses their uploads and purchases too. */
export function CustomerRoute() {
  return <RoleGate>{(role) => (isStaff(role) ? <Navigate to={homePath(role)} replace /> : <Outlet />)}</RoleGate>;
}
