import type { CaseDocument } from "@/types/case";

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

// ---- Admin (reviewer) ----

export type CallOutcome = "talked" | "no_answer";

/** A paid call. */
export interface AdminCallSummary {
  id: string;
  claimedBy?: { id: string; name: string };
  scheduledAt?: string;
  completedAt?: string;
}

export interface CallAttempt {
  id: string;
  outcome: CallOutcome;
  leftMessage: boolean;
  /** Only when they talked. */
  durationMinutes?: number;
  notes: string;
  madeBy?: string;
  madeAt: string;
}

export interface AdminCall extends AdminCallSummary {
  /** Newest first. */
  attempts: CallAttempt[];
}

export interface AdminQueueItem {
  id: string;
  status: ReviewStatus;
  /** What the case is called: its first document. */
  name: string;
  customerName: string;
  customerEmail: string;
  paidAt?: string;
  dueAt?: string;
  completedAt?: string;
  call?: AdminCallSummary;
}

/** A paid review, as listed in the admin's history. */
export interface HistoryItem {
  id: string;
  status: ReviewStatus;
  name: string;
  /** Every file of the case, including deleted ones. */
  fileNames: string[];
  customerName: string;
  customerEmail: string;
  /** Who delivered it. Missing until then, and for old reviews where it wasn't recorded. */
  reviewer?: { id: string; name: string };
  paidAt: string;
  completedAt?: string;
  call?: AdminCallSummary;
}

export interface CasePayment {
  id: string;
  type: "subscription" | "human_review" | "one_time" | "call_addon";
  status: "pending" | "succeeded" | "failed" | "refunded";
  amountCents: number;
  createdAt: string;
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
  name: string;
  coverageStart?: string;
  coverageEnd?: string;
  documents: (CaseDocument & { addedAfterPayment: boolean })[];
  deletedDocuments: { id: string; name: string; uploadedAt: string }[];
  /** The case's other requests, newest first. */
  otherReviews: { id: string; status: ReviewStatus; requestedAt: string; completedAt?: string }[];
  /** Admins only. */
  payments?: CasePayment[];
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
  call?: AdminCall;
}
