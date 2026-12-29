import type { FastifyRequest, FastifyReply } from "fastify";
import { ErrorCode } from "../types/index";
import { sendErrorResponse } from "../utils/errors";
import { auth } from "../utils/auth";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import { user, type Role } from "../db/auth-schema.js";

// Get user from Better-Auth session
export async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  try {
    request.log.debug("Authenticating request");

    // Create headers object
    const headers: Record<string, string> = {};
    Object.keys(request.headers).forEach((key) => {
      const value = request.headers[key];
      if (value) {
        headers[key] = Array.isArray(value) ? value.join(", ") : value;
      }
    });

    request.log.debug("Getting session from Better Auth");

    // Get session from Better Auth - only pass headers, not body (for multipart requests)
    const session = await auth.api.getSession({ headers });

    if (!session || !session.user) {
      request.log.warn("No session or user found");
      return sendErrorResponse(reply, 401, ErrorCode.UNAUTHORIZED, "Authentication required");
    }

    request.log.debug(`User authenticated: ${session.user.email}`);

    // Always read the role itself, never a copy from the session, so a role change applies from the next request
    const [account] = await db.select({ role: user.role }).from(user).where(eq(user.id, session.user.id));
    if (!account) {
      return sendErrorResponse(reply, 401, ErrorCode.UNAUTHORIZED, "Authentication required");
    }

    // Attach user to request (now properly typed via module augmentation)
    request.user = {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name || undefined,
      sessionId: session.session.id,
      role: account.role,
    };
  } catch (error) {
    request.log.error(error, "Error authenticating user");
    return sendErrorResponse(reply, 401, ErrorCode.UNAUTHORIZED, "Authentication required");
  }
}

// Middleware to require authentication
export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  await authenticate(request, reply);

  // If user is not set, authenticate already sent the error response
  if (!request.user) {
    return;
  }
}

async function requireRole(request: FastifyRequest, reply: FastifyReply, roles: Role[], message: string): Promise<void> {
  await authenticate(request, reply);
  if (!request.user) {
    return;
  }
  if (!roles.includes(request.user.role)) {
    request.user = undefined;
    return sendErrorResponse(reply, 403, ErrorCode.FORBIDDEN, message);
  }
}

// Middleware for what only customers may do: adding policies, requesting reviews and paying. Staff accounts are for work only.
export async function requireCustomer(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  return requireRole(
    request,
    reply,
    ["customer"],
    "Staff accounts can't upload policies or buy reviews. Use a separate customer account for your own policy."
  );
}

// Middleware to require a reviewer or an admin. Sends 401/403 itself and leaves request.user unset on failure.
export async function requireReviewer(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  return requireRole(request, reply, ["reviewer", "admin"], "Reviewer access required");
}

// Middleware to require an admin. Sends 401/403 itself and leaves request.user unset on failure.
export async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  return requireRole(request, reply, ["admin"], "Admin access required");
}
