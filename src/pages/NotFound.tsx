import { Link } from "react-router-dom";
import { buttonVariants } from "@/components/ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { useUser } from "@/hooks/useUser";
import { homePath, isStaff } from "@/lib/roles";
import { cn } from "@/lib/utils";

export function NotFound() {
  const { isAuthenticated } = useAuth();
  const { data: user } = useUser();

  return (
    <div className="container mx-auto px-4 py-24 text-center">
      <p className="mb-2 text-sm font-medium text-primary">404</p>
      <h1 className="mb-4 text-3xl font-bold">Page not found</h1>
      <p className="mb-8 text-muted-foreground">
        We couldn't find that page. The link may be mistyped, or the page may have moved.
      </p>
      <Link to={isAuthenticated ? homePath(user?.role) : "/"} className={cn(buttonVariants())}>
        {!isAuthenticated ? "Go to home page" : isStaff(user?.role) ? "Go to queue" : "Go to dashboard"}
      </Link>
    </div>
  );
}
