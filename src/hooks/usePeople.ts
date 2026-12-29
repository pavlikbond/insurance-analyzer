import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api";
import type { InvitationResult, PeopleResponse, StaffInvitation, StaffRole } from "@/types/people";
import type { Role } from "@/types/user";

const keys = {
  all: ["admin", "people"] as const,
  people: (search: string) => [...keys.all, "list", search] as const,
  invitations: () => [...keys.all, "invitations"] as const,
};

const post = <T>(path: string, body?: object) =>
  apiRequest<T>(path, { method: "POST", ...(body && { body: JSON.stringify(body) }) });

export function usePeople(search: string) {
  return useQuery({
    queryKey: keys.people(search),
    queryFn: () => apiRequest<PeopleResponse>(`/admin/people?search=${encodeURIComponent(search)}`),
    placeholderData: keepPreviousData,
  });
}

export function useInvitations() {
  return useQuery({
    queryKey: keys.invitations(),
    queryFn: () => apiRequest<{ invitations: StaffInvitation[] }>("/admin/invitations"),
  });
}

/** A change to people or invitations. Never retried on its own; the lists reload even when it fails, as they may be stale. */
function usePeopleMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    retry: false,
    onSettled: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useChangeRole() {
  return usePeopleMutation(({ id, role }: { id: string; role: Role }) =>
    apiRequest<{ success: boolean }>(`/admin/people/${id}/role`, { method: "PATCH", body: JSON.stringify({ role }) })
  );
}

export function useInvite() {
  return usePeopleMutation((data: { email: string; role: StaffRole }) => post<InvitationResult>("/admin/invitations", data));
}

export function useReplaceInvitation() {
  return usePeopleMutation((id: string) => post<InvitationResult>(`/admin/invitations/${id}/replace`));
}

export function useCancelInvitation() {
  return usePeopleMutation((id: string) => post<{ success: boolean }>(`/admin/invitations/${id}/cancel`));
}

// ---- For the invited person ----

export function useInvitation(token: string | null) {
  return useQuery({
    queryKey: ["invitation", token],
    queryFn: () => post<{ email: string; role: StaffRole }>("/invitations/lookup", { token }),
    enabled: !!token,
    retry: false,
    staleTime: 0,
  });
}

export function useAcceptInvitation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { token: string; password?: string }) => post<{ role: StaffRole }>("/invitations/accept", data),
    retry: false,
    // Wait for the new role, otherwise the reviewer pages would still turn the person away
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["user", "me"] }),
  });
}
