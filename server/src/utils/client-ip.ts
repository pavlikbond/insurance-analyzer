import type { FastifyRequest } from "fastify";

/** Header used to hand the client address to Better Auth. Always set by us, replacing whatever the client sent. */
export const CLIENT_IP_HEADER = "x-client-ip";

/** Render sets RENDER on its servers. Elsewhere nothing sits in front of the app, so forwarded headers mean nothing. */
const isOnRender = () => !!process.env.RENDER;

/** Fastify's trustProxy: only the proxy that connects to us, so a client can't choose its own address or protocol. */
export const trustProxy = () => (isOnRender() ? (_address: string, hop: number) => hop === 0 : false);

/**
 * The visitor's address, for rate limits and logs.
 *
 * Clients can put anything in X-Forwarded-For, and Render appends to it. CF-Connecting-IP is overwritten on every
 * public request to Render, so it is only read there.
 */
export function clientIp(request: FastifyRequest): string {
  const header = isOnRender() ? request.headers["cf-connecting-ip"] : undefined;
  return typeof header === "string" && header ? header : request.ip;
}
