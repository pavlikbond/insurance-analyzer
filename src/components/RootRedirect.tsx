import { Navigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

/**
 * The marketing site (Astro, /site) owns the landing page. In the app, "/" just sends people where they belong.
 */
export function RootRedirect() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-muted-foreground">Loading...</div>
      </div>
    );
  }

  return <Navigate to={isAuthenticated ? "/dashboard" : "/signin"} replace />;
}
