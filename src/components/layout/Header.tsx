import { useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useUser } from "@/hooks/useUser";
import { signOut } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { User, Settings, LogOut } from "lucide-react";
import { useReturnPath } from "@/hooks/useReturnPath";
import { withReturnPath } from "@/lib/return-path";
import { cn } from "@/lib/utils";

// Reusable navigation link styles
const navLinkBase =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all h-9 px-4 py-2 cursor-pointer";
const navLinkGhost = cn(navLinkBase, "hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50");
const navLinkPrimary = cn(navLinkBase, "bg-primary text-primary-foreground hover:bg-primary/90");
const mobileNavLink = "block px-4 py-2 rounded-md hover:bg-accent transition-colors cursor-pointer";
const mobileNavLinkPrimary =
  "block px-4 py-2 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer";

// Extra pages for reviewers and admins
const REVIEWER_LINKS = [{ to: "/admin/reviews", label: "Reviewer" }];
const ADMIN_LINKS = [...REVIEWER_LINKS, { to: "/admin/people", label: "People" }];

// Landing page sections, shown to signed-out visitors
const SECTION_LINKS = [
  { to: "/#how-it-works", label: "How it works" },
  { to: "/#pricing", label: "Pricing" },
  { to: "/#faq", label: "FAQ" },
];

export function Header() {
  const { user: authUser, isAuthenticated, isLoading } = useAuth();
  const { data: profile } = useUser();
  const user = authUser;
  const staffLinks = profile?.role === "admin" ? ADMIN_LINKS : profile?.role === "reviewer" ? REVIEWER_LINKS : [];
  const navigate = useNavigate();
  const location = useLocation();
  const returnPath = useReturnPath();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Check if a route is active
  const isActive = (path: string) => {
    return location.pathname.startsWith(path);
  };

  const handleSignOut = async () => {
    // Leave the protected page first; otherwise ProtectedRoute sends the signed-out user to /signin
    navigate("/");
    const { error } = await signOut();
    if (error) toast.error("Could not sign you out. Please try again.");
  };

  const closeMobileMenu = () => {
    setIsMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-50 border-b bg-background">
      <div className="container mx-auto px-4">
        <div className="flex h-16 items-center justify-between">
          <Link to={isAuthenticated ? "/dashboard" : "/"} onClick={closeMobileMenu} className="flex items-center gap-2">
            {/* The full logo is too wide to sit beside the buttons on a phone */}
            <img src="/favicon.svg" alt="Vetted Coverage" width={32} height={32} className="h-8 w-8 sm:hidden" />
            <img src="/logo-red.svg" alt="Vetted Coverage" width={173} height={24} className="hidden h-6 w-auto sm:block" />
          </Link>

          {isLoading ? null : isAuthenticated ? (
            <>
              {/* Desktop Navigation */}
              <nav className="hidden md:flex items-center gap-1 lg:gap-4">
                <Link
                  to="/dashboard"
                  className={cn(
                    navLinkGhost,
                    isActive("/dashboard") && "bg-accent text-accent-foreground font-semibold"
                  )}
                >
                  Dashboard
                </Link>
                <Link
                  to="/policies"
                  className={cn(
                    navLinkGhost,
                    isActive("/policies") && "bg-accent text-accent-foreground font-semibold"
                  )}
                >
                  Policies
                </Link>
                <Link
                  to="/reviews"
                  className={cn(navLinkGhost, isActive("/reviews") && "bg-accent text-accent-foreground font-semibold")}
                >
                  Reviews
                </Link>
                {staffLinks.map(({ to, label }) => (
                  <Link
                    key={to}
                    to={to}
                    className={cn(navLinkGhost, isActive(to) && "bg-accent text-accent-foreground font-semibold")}
                  >
                    {label}
                  </Link>
                ))}

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" className="gap-2">
                      <User className="h-4 w-4" />
                      <span className="hidden lg:inline">{user?.name || user?.email}</span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onClick={() => navigate("/settings")}
                      className={isActive("/settings") ? "bg-accent" : ""}
                    >
                      <Settings className="mr-2 h-4 w-4" />
                      Settings
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={handleSignOut}>
                      <LogOut className="mr-2 h-4 w-4" />
                      Sign Out
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </nav>
            </>
          ) : (
            <>
              {/* Desktop Navigation */}
              <nav className="hidden md:flex items-center gap-2">
                {SECTION_LINKS.map(({ to, label }) => (
                  <Link key={to} to={to} className={navLinkGhost}>
                    {label}
                  </Link>
                ))}
                <Link to={withReturnPath("/signin", returnPath)} className={navLinkGhost}>
                  Sign In
                </Link>
                <Link to={withReturnPath("/signup", returnPath)} className={navLinkPrimary}>
                  Get Started
                </Link>
              </nav>
            </>
          )}

          {/* Mobile Hamburger Button */}
          <button
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="md:hidden flex flex-col justify-center items-center w-10 h-10 gap-1.5 p-2 rounded-md hover:bg-accent transition-colors cursor-pointer"
            aria-label="Toggle menu"
            aria-expanded={isMobileMenuOpen}
          >
            <span
              className={cn(
                "block w-6 h-0.5 bg-foreground transition-all duration-300 ease-in-out",
                isMobileMenuOpen && "rotate-45 translate-y-2"
              )}
            />
            <span
              className={cn(
                "block w-6 h-0.5 bg-foreground transition-all duration-300 ease-in-out",
                isMobileMenuOpen && "opacity-0"
              )}
            />
            <span
              className={cn(
                "block w-6 h-0.5 bg-foreground transition-all duration-300 ease-in-out",
                isMobileMenuOpen && "-rotate-45 -translate-y-2"
              )}
            />
          </button>
        </div>

        {/* Mobile Menu Dropdown - overlays the page so closing it doesn't shift the content being scrolled to */}
        <div
          className={cn(
            "md:hidden absolute inset-x-0 top-full overflow-hidden bg-background transition-all duration-300 ease-in-out",
            isMobileMenuOpen ? "max-h-96 opacity-100" : "max-h-0 opacity-0"
          )}
        >
          <nav className="container mx-auto px-4 py-4 space-y-2 border-b">
            {isAuthenticated ? (
              <>
                <Link
                  to="/dashboard"
                  onClick={closeMobileMenu}
                  className={cn(
                    mobileNavLink,
                    isActive("/dashboard") && "bg-accent text-accent-foreground font-semibold"
                  )}
                >
                  Dashboard
                </Link>
                <Link
                  to="/policies"
                  onClick={closeMobileMenu}
                  className={cn(
                    mobileNavLink,
                    isActive("/policies") && "bg-accent text-accent-foreground font-semibold"
                  )}
                >
                  Policies
                </Link>
                <Link
                  to="/reviews"
                  onClick={closeMobileMenu}
                  className={cn(
                    mobileNavLink,
                    isActive("/reviews") && "bg-accent text-accent-foreground font-semibold"
                  )}
                >
                  Reviews
                </Link>
                {staffLinks.map(({ to, label }) => (
                  <Link
                    key={to}
                    to={to}
                    onClick={closeMobileMenu}
                    className={cn(mobileNavLink, isActive(to) && "bg-accent text-accent-foreground font-semibold")}
                  >
                    {label}
                  </Link>
                ))}
                <div className="border-t pt-2 mt-2">
                  <Link
                    to="/settings"
                    onClick={closeMobileMenu}
                    className={cn(
                      mobileNavLink,
                      "flex items-center gap-2",
                      isActive("/settings") && "bg-accent text-accent-foreground font-semibold"
                    )}
                  >
                    <Settings className="h-4 w-4" />
                    Settings
                  </Link>
                  <button
                    onClick={() => {
                      closeMobileMenu();
                      handleSignOut();
                    }}
                    className="flex items-center gap-2 w-full px-4 py-2 rounded-md hover:bg-accent transition-colors text-left cursor-pointer"
                  >
                    <LogOut className="h-4 w-4" />
                    Sign Out
                  </button>
                  <div className="px-4 py-2 text-sm text-muted-foreground">
                    <User className="h-4 w-4 inline mr-2" />
                    {user?.name || user?.email}
                  </div>
                </div>
              </>
            ) : (
              <>
                {SECTION_LINKS.map(({ to, label }) => (
                  <Link key={to} to={to} onClick={closeMobileMenu} className={mobileNavLink}>
                    {label}
                  </Link>
                ))}
                <Link to={withReturnPath("/signin", returnPath)} onClick={closeMobileMenu} className={mobileNavLink}>
                  Sign In
                </Link>
                <Link
                  to={withReturnPath("/signup", returnPath)}
                  onClick={closeMobileMenu}
                  className={mobileNavLinkPrimary}
                >
                  Get Started
                </Link>
              </>
            )}
          </nav>
        </div>
      </div>
    </header>
  );
}
