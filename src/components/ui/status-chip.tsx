import * as React from "react";
import { Badge } from "@/components/ui/badge";
import type { ReviewStatus } from "@/types/review";
import { cn } from "@/lib/utils";

type BadgeProps = React.ComponentProps<typeof Badge>;

interface StatusChipProps extends Omit<BadgeProps, "variant" | "children"> {
  status: ReviewStatus;
  className?: string;
}

const LABELS: Record<ReviewStatus, string> = {
  pending: "Awaiting payment",
  queued: "In queue",
  in_progress: "In review",
  completed: "Delivered",
  cancelled: "Cancelled",
};

const VARIANTS: Record<ReviewStatus, BadgeProps["variant"]> = {
  pending: "outline",
  queued: "secondary",
  in_progress: "secondary",
  completed: "default",
  cancelled: "outline",
};

/** Standardized chip for a human review's status. */
export function StatusChip({ status, className, ...props }: StatusChipProps) {
  return (
    <Badge variant={VARIANTS[status] ?? "outline"} className={cn(status === "cancelled" && "text-muted-foreground", className)} {...props}>
      {LABELS[status] ?? status}
    </Badge>
  );
}
