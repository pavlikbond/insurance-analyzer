import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/api";
import type { CallOutcome } from "@/types/review";

export interface AttemptInput {
  madeAt: string;
  notes: string;
  /** Only when they talked. */
  durationMinutes?: number;
  /** Only when there was no answer. */
  leftMessage?: boolean;
}

type CallAction =
  | { type: "claim" }
  | { type: "unclaim" }
  | { type: "schedule"; scheduledAt: string | null }
  | { type: "log"; outcome: CallOutcome; attempt: AttemptInput }
  | { type: "edit"; attemptId: string; attempt: AttemptInput }
  | { type: "remove"; attemptId: string };

function requestFor(action: CallAction): [path: string, method: string, body?: object] {
  switch (action.type) {
    case "claim":
    case "unclaim":
      return [`/${action.type}`, "POST"];
    case "schedule":
      return ["", "PATCH", { scheduledAt: action.scheduledAt }];
    case "log":
      return ["/attempts", "POST", { outcome: action.outcome, ...action.attempt }];
    case "edit":
      return [`/attempts/${action.attemptId}`, "PATCH", action.attempt];
    case "remove":
      return [`/attempts/${action.attemptId}`, "DELETE"];
  }
}

/** Everything staff can do with a paid call. The page reloads even when it fails, as someone else may have changed the call. */
export function useCallAction(callId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: CallAction) => {
      const [path, method, body] = requestFor(action);
      return apiRequest<{ success: boolean }>(`/admin/calls/${callId}${path}`, {
        method,
        ...(body && { body: JSON.stringify(body) }),
      });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin", "reviews"] }),
  });
}
