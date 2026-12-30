import type { FastifyRequest } from "fastify";
import { clientIp } from "./client-ip.js";

/** Removes invitation, password-reset and email confirmation tokens from a URL, also when it is nested in another URL's parameters. */
export function redactUrl(url: string): string {
  return url
    .replace(/((?:\/|%2F)(?:invite|reset-password|confirm)(?:\/|%2F))[\w-]+/gi, "$1[redacted]")
    .replace(/([?&]token=)[^&#]+/gi, "$1[redacted]");
}

/** Fastify's default request log fields, with tokens removed from the URL. */
export function serializeRequest(request: FastifyRequest) {
  return {
    method: request.method,
    url: redactUrl(request.url),
    host: request.host,
    remoteAddress: clientIp(request),
    remotePort: request.socket?.remotePort,
  };
}
