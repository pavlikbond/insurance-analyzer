import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api";
import type {
  AdminQueueItem,
  AdminReviewDetail,
  CreateReviewRequest,
  CreateReviewResponse,
  Pricing,
  ReviewDetail,
  ReviewsResponse,
  ReviewStatus,
} from "@/types/review";

const keys = {
  all: ["reviews"] as const,
  list: () => [...keys.all, "list"] as const,
  detail: (id: string) => [...keys.all, "detail", id] as const,
  pricing: ["pricing"] as const,
  adminQueue: (status?: string) => ["admin", "reviews", "queue", status ?? "all"] as const,
  adminDetail: (id: string) => ["admin", "reviews", "detail", id] as const,
};

export function usePricing() {
  return useQuery({
    queryKey: keys.pricing,
    queryFn: () => apiRequest<Pricing>("/pricing"),
    staleTime: 5 * 60 * 1000,
  });
}

export function useReviews() {
  return useQuery({
    queryKey: keys.list(),
    queryFn: () => apiRequest<ReviewsResponse>("/reviews"),
  });
}

export function useReview(id: string | undefined) {
  return useQuery({
    queryKey: keys.detail(id ?? ""),
    queryFn: () => apiRequest<ReviewDetail>(`/reviews/${id}`),
    enabled: !!id,
  });
}

export function useCreateReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateReviewRequest) =>
      apiRequest<CreateReviewResponse>("/reviews", { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

/** Start (or restart) payment for an unpaid review. Resolves to the Stripe-hosted checkout URL. */
export function useRestartCheckout() {
  return useMutation({
    mutationFn: (id: string) => apiRequest<{ checkoutUrl: string }>(`/reviews/${id}/checkout`, { method: "POST" }),
  });
}

/** Start checkout for the $100 call add-on. */
export function useBuyCall() {
  return useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ checkoutUrl: string }>(`/reviews/${id}/call-checkout`, { method: "POST" }),
  });
}

/** Pull payment state from Stripe after returning from checkout (covers the webhook arriving late). */
export function useSyncReview() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ status: ReviewStatus; callPaid: boolean; reviewProcessing: boolean; callProcessing: boolean }>(
        `/reviews/${id}/sync`,
        { method: "POST" }
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.all }),
  });
}

// ---- Admin (reviewer) ----

export function useAdminQueue(status?: string) {
  return useQuery({
    queryKey: keys.adminQueue(status),
    queryFn: () =>
      apiRequest<{ reviews: AdminQueueItem[]; total: number }>(
        `/admin/reviews${status ? `?status=${encodeURIComponent(status)}` : ""}`
      ),
  });
}

export function useAdminReview(id: string | undefined) {
  return useQuery({
    queryKey: keys.adminDetail(id ?? ""),
    queryFn: () => apiRequest<AdminReviewDetail>(`/admin/reviews/${id}`),
    enabled: !!id,
  });
}

export function useAdminSaveReview(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { assessment?: string; reviewerNotes?: string }) =>
      apiRequest<{ success: boolean; status: ReviewStatus }>(`/admin/reviews/${id}`, {
        method: "PATCH",
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.adminDetail(id) });
      queryClient.invalidateQueries({ queryKey: ["admin", "reviews", "queue"] });
    },
  });
}

export function useAdminAiDraft(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<{ aiDraft: string }>(`/admin/reviews/${id}/ai-draft`, { method: "POST" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.adminDetail(id) }),
  });
}

export function useAdminDeliver(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<{ success: boolean }>(`/admin/reviews/${id}/deliver`, { method: "POST" }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.adminDetail(id) });
      queryClient.invalidateQueries({ queryKey: ["admin", "reviews", "queue"] });
    },
  });
}

export function useAdminPublish(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { assessment: string; notify: boolean }) =>
      apiRequest<{ success: boolean }>(`/admin/reviews/${id}/publish`, { method: "POST", body: JSON.stringify(data) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.adminDetail(id) }),
  });
}

export function useAdminRefund(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (kind: "review" | "call") =>
      apiRequest<{ refunded: boolean }>(`/admin/reviews/${id}/refund`, { method: "POST", body: JSON.stringify({ kind }) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: keys.adminDetail(id) });
      queryClient.invalidateQueries({ queryKey: ["admin", "reviews", "queue"] });
    },
  });
}
