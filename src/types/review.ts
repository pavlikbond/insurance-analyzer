export type ReviewStatus = "pending" | "queued" | "in_progress" | "completed" | "cancelled";

export const POLICY_TYPES = [
  { value: "homeowners", label: "Homeowners" },
  { value: "condo", label: "Condo" },
  { value: "renters", label: "Renters" },
  { value: "landlord", label: "Landlord / rental property" },
  { value: "auto", label: "Auto" },
  { value: "umbrella", label: "Umbrella" },
  { value: "commercial", label: "Commercial" },
  { value: "other", label: "Other" },
] as const;

export type PolicyType = (typeof POLICY_TYPES)[number]["value"];

export interface IntakeAnswers {
  policyType: PolicyType;
  state: string;
  carrier?: string;
  propertyDetails?: string;
  claimsHistory?: string;
  concerns?: string;
}

export interface Pricing {
  reviewPriceCents: number;
  callPriceCents: number;
  turnaroundDays: number;
}

export interface Review {
  id: string;
  status: ReviewStatus;
  policy?: {
    id: string;
    originalFileName: string;
    coverageStart: string;
    coverageEnd?: string;
  };
  requestedAt: string;
  paidAt?: string;
  dueAt?: string;
  completedAt?: string;
  /** Only present once the review is delivered (status = completed). */
  assessment?: string;
  /** Set when an update was published after delivery. */
  assessmentUpdatedAt?: string;
  callPaid: boolean;
  callPaidAt?: string;
  bookingUrl?: string;
}

export interface ReviewDetail extends Review {
  intake?: IntakeAnswers;
  contactPhone?: string;
  pdfUrl?: string;
}

export interface ReviewsResponse {
  reviews: Review[];
  total: number;
}

export interface CreateReviewRequest {
  policyId: string;
  intake: IntakeAnswers;
  contactPhone: string;
  contactConsent: true;
}

export interface CreateReviewResponse {
  reviewId: string;
  checkoutUrl: string;
}

// ---- Admin (reviewer) ----

export interface AdminQueueItem {
  id: string;
  status: ReviewStatus;
  policyName: string;
  customerName: string;
  customerEmail: string;
  paidAt?: string;
  dueAt?: string;
  completedAt?: string;
  callPaid: boolean;
}

export interface ReviewVersion {
  version: number;
  assessment: string;
  publishedAt: string;
  publishedBy?: string;
}

export interface AdminReviewDetail {
  id: string;
  status: ReviewStatus;
  customer: { name: string; email: string; phone?: string };
  policy?: {
    id: string;
    originalFileName: string;
    coverageStart: string;
    coverageEnd?: string;
    description?: string;
  };
  pdfUrl?: string;
  intake?: IntakeAnswers;
  /** The reviewer's working text, including unpublished edits. */
  assessment: string;
  /** What the customer sees. Only present once delivered. */
  publishedAssessment?: string;
  assessmentUpdatedAt?: string;
  /** Newest first. */
  versions: ReviewVersion[];
  aiDraft?: string;
  reviewerNotes: string;
  requestedAt: string;
  paidAt?: string;
  dueAt?: string;
  completedAt?: string;
  callPaidAt?: string;
}
