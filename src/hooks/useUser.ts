import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import type { User } from "@/types/user";

export function useUser() {
  const { isAuthenticated } = useAuth();

  return useQuery({
    queryKey: ["user", "me"],
    queryFn: () => apiRequest<User>("/user/me"),
    enabled: isAuthenticated,
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (data: { name?: string }) => {
      return apiRequest<User>("/user/me", {
        method: "PATCH",
        body: JSON.stringify(data),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user", "me"] });
    },
  });
}
