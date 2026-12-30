import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest, apiUpload } from "@/lib/api";
import type { Case, CaseDetails, CaseRequest } from "@/types/case";
import type { Pricing, ReviewStatus } from "@/types/review";

const keys = {
  all: ["cases"] as const,
  list: () => [...keys.all, "list"] as const,
  detail: (id: string) => [...keys.all, "detail", id] as const,
  pricing: ["pricing"] as const,
};

export function usePricing() {
  return useQuery({
    queryKey: keys.pricing,
    queryFn: () => apiRequest<Pricing>("/pricing"),
    staleTime: 5 * 60 * 1000,
  });
}

export function useCases() {
  return useQuery({
    queryKey: keys.list(),
    queryFn: () => apiRequest<{ cases: Case[]; total: number }>("/cases"),
  });
}

export function useCase(id: string | undefined) {
  return useQuery({
    queryKey: keys.detail(id ?? ""),
    queryFn: () => apiRequest<CaseDetails>(`/cases/${id}`),
    enabled: !!id,
  });
}

/** Save the request form: a new case, or new answers for one that isn't paid for yet. */
export function useSaveCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: CaseRequest & { id?: string }) =>
      apiRequest<{ id: string }>(id ? `/cases/${id}` : "/cases", { method: id ? "PUT" : "POST", body: JSON.stringify(data) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useAddDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ caseId, file }: { caseId: string; file: File }) => {
      const formData = new FormData();
      formData.append("file", file);
      return apiUpload<{ id: string; name: string }>(`/cases/${caseId}/documents`, formData);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useDeleteDocument() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ caseId, documentId }: { caseId: string; documentId: string }) =>
      apiRequest<{ success: boolean }>(`/cases/${caseId}/documents/${documentId}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

/** Start (or restart) payment for a review. Resolves to the Stripe-hosted checkout URL. */
export function useReviewCheckout() {
  return useMutation({
    mutationFn: (caseId: string) => apiRequest<{ checkoutUrl: string }>(`/cases/${caseId}/checkout`, { method: "POST" }),
  });
}

/** Start checkout for the call add-on. */
export function useCallCheckout() {
  return useMutation({
    mutationFn: (caseId: string) => apiRequest<{ checkoutUrl: string }>(`/cases/${caseId}/call-checkout`, { method: "POST" }),
  });
}

/** Pull payment state from Stripe after returning from checkout (covers the webhook arriving late). */
export function useSyncCase() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (caseId: string) =>
      apiRequest<{ status?: ReviewStatus; callPaid: boolean; reviewProcessing: boolean; callProcessing: boolean }>(
        `/cases/${caseId}/sync`,
        { method: "POST" }
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

/** Which case a review belongs to, for links from before cases existed. */
export function useCaseOfReview(reviewId: string | undefined) {
  return useQuery({
    queryKey: ["case-of-review", reviewId],
    queryFn: () => apiRequest<{ caseId: string }>(`/reviews/${reviewId}`),
    enabled: !!reviewId,
  });
}
