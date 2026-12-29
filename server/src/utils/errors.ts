import type { FastifyReply, FastifyRequest } from "fastify";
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

