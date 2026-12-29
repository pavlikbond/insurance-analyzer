import type { FastifyRequest } from "fastify";
import type { Role } from "../db/auth-schema";

// User type from Better-Auth
export interface User {
  id: string;
  email: string;
  name?: string;
  sessionId: string;
  /** Read from the database for this request. */
  role: Role;
}

// Extend FastifyRequest to include user info from Better-Auth
export interface AuthenticatedRequest extends FastifyRequest {
  user: User;
}

// Module augmentation to add user to FastifyRequest
declare module "fastify" {
  interface FastifyRequest {
    user?: User;
  }
}

// API Error response
export interface ApiError {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

// Common error codes
export enum ErrorCode {
  UNAUTHORIZED = "UNAUTHORIZED",
  FORBIDDEN = "FORBIDDEN",
  NOT_FOUND = "NOT_FOUND",
  CONFLICT = "CONFLICT",
  VALIDATION_ERROR = "VALIDATION_ERROR",
  FILE_TOO_LARGE = "FILE_TOO_LARGE",
  INVALID_FILE_TYPE = "INVALID_FILE_TYPE",
  PROCESSING_ERROR = "PROCESSING_ERROR",
  RATE_LIMIT_EXCEEDED = "RATE_LIMIT_EXCEEDED",
  INTERNAL_ERROR = "INTERNAL_ERROR",
  INVITATION_EXPIRED = "INVITATION_EXPIRED",
  INVITATION_USED = "INVITATION_USED",
  INVITATION_CANCELLED = "INVITATION_CANCELLED",
  WRONG_ACCOUNT = "WRONG_ACCOUNT",
  PASSWORD_REQUIRED = "PASSWORD_REQUIRED",
  PASSWORD_INCORRECT = "PASSWORD_INCORRECT",
}

