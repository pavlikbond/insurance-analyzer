import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useSession } from "@/lib/auth-client";
import { queryClient } from "@/lib/queryClient";

interface AuthContextType {
  user: {
    id: string;
    email: string;
    name?: string;
  } | null;
  isAuthenticated: boolean;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Call useSession() once at the top level - this is the only place it's called
  const { data: session, isPending } = useSession();

  // Better Auth reports isPending again on every background re-check while signed out (e.g. when the tab regains
  // focus). Only the first check counts as loading, so forms and the header don't blank out.
  const [hasLoaded, setHasLoaded] = useState(false);
  if (!isPending && !hasLoaded) setHasLoaded(true);

  // Drop cached account data when the user signs out or changes, so the next person never sees it
  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) return;
    return () => queryClient.clear();
  }, [userId]);

  const value: AuthContextType = {
    user: session?.user || null,
    isAuthenticated: !!session?.user,
    isLoading: isPending && !hasLoaded,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
