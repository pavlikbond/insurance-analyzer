import type { IntakeAnswers, ReviewStatus } from "@/types/review";

export interface CaseDocument {
  id: string;
  name: string;
  fileSize: number;
  uploadedAt: string;
  /** Download link, valid for 1 hour. Only in the details of a case. */
  url?: string;
}

export interface CaseReview {
  id: string;
  status: ReviewStatus;
  requestedAt: string;
  paidAt?: string;
  completedAt?: string;
  /** Only present once the review is delivered (status = completed). */
  assessment?: string;
  /** Set when an update was published after delivery. */
  assessmentUpdatedAt?: string;
}

export interface Case {
  id: string;
  name: string;
  createdAt: string;
  coverageStart?: string; // YYYY-MM-DD
  coverageEnd?: string;
  documents: CaseDocument[];
  review?: CaseReview;
  /** Set once a call is paid for. */
  call?: { scheduledAt?: string; completedAt?: string };
  bookingUrl?: string;
  /** Whether a review can be paid for right now. */
  canPay: boolean;
  canAddDocuments: boolean;
}

export interface CaseDetails extends Case {
  intake?: IntakeAnswers;
  contactPhone?: string;
}

export interface CaseRequest {
  coverageStart: string;
  intake: IntakeAnswers;
  contactPhone: string;
  contactConsent: true;
}
