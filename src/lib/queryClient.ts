import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiRequestError } from "./api";

// A refusal can mean the person's role has changed since it was loaded, so load it again. Menus and pages follow.
function reloadRoleIfRefused(error: unknown) {
  if (error instanceof ApiRequestError && error.code === "FORBIDDEN") {
    queryClient.invalidateQueries({ queryKey: ["user", "me"] });
  }
}

export const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: reloadRoleIfRefused }),
  mutationCache: new MutationCache({ onError: reloadRoleIfRefused }),
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: 1,
      refetchOnWindowFocus: false,
    },
    mutations: {
      retry: 1,
    },
  },
});
