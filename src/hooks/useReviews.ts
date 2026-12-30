import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api";
import type {
  AdminQueueItem,
  AdminReviewDetail,
  ReviewStatus,
} from "@/types/review";

const keys = {
  adminQueue: (status?: string) => ["admin", "reviews", "queue", status ?? "all"] as const,
  adminDetail: (id: string) => ["admin", "reviews", "detail", id] as const,
};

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
