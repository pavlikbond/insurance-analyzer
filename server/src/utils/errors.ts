import type { FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { ErrorCode, type ApiError } from "../types/index.js";

export function createErrorResponse(
  code: ErrorCode,
  message: string,
  details?: unknown
): ApiError {
  return {
    error: {
      code,
      message,
      ...(details !== undefined && details !== null ? { details } : {}),
    },
  };
}

export function sendErrorResponse(
  reply: FastifyReply,
  statusCode: number,
  code: ErrorCode,
  message: string,
  details?: unknown
) {
  return reply.status(statusCode).send(createErrorResponse(code, message, details));
}

/** Throw to answer with this error. Rolls back when thrown inside a transaction. Needs `handleErrors` around the route. */
export class RequestError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: ErrorCode,
    message: string
  ) {
    super(message);
  }
}

/** The value, checked against the schema, or a RequestError with the first problem. */
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new RequestError(400, ErrorCode.VALIDATION_ERROR, parsed.error.issues[0]?.message ?? "Invalid request");
  }
  return parsed.data;
}

/** Wraps a route handler: a RequestError becomes its response, anything else is logged and answered with a 500. */
export function handleErrors(
  failureMessage: string,
  handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>
) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      return await handler(request, reply);
    } catch (error) {
      if (error instanceof RequestError) return sendErrorResponse(reply, error.statusCode, error.code, error.message);
      request.log.error(error, failureMessage);
      return sendErrorResponse(reply, 500, ErrorCode.INTERNAL_ERROR, failureMessage);
    }
  };
}

