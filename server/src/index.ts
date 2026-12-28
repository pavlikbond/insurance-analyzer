import Fastify from "fastify";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { appConfig } from "./config/index.js";
import { errorHandler } from "./middleware/error-handler.js";
import { registerRoutes } from "./routes/index.js";
import { serializeRequest } from "./utils/log-url.js";

const server = Fastify({
  // Render terminates TLS in front of us; trust X-Forwarded-* so rate limiting sees real client IPs
  trustProxy: true,
  logger: {
    level: appConfig.nodeEnv === "production" ? "info" : "debug",
    serializers: { req: serializeRequest },
    transport:
      appConfig.nodeEnv === "development"
        ? {
            target: "pino-pretty",
            options: {
              translateTime: "HH:MM:ss Z",
              ignore: "pid,hostname",
            },
          }
        : undefined,
  },
});

// Register plugins
async function buildServer() {
  // Cookies (for Better-Auth sessions)
  await server.register(cookie, {
    secret: appConfig.betterAuth.secret,
  });

  // CORS
  await server.register(cors, {
    // In production the SPA is served from this same origin, so CORS is only needed for local dev
    origin: appConfig.nodeEnv === "production" ? [appConfig.frontendOrigin] : true,
    credentials: true,
  });

  // Multipart (for file uploads)
  await server.register(multipart, {
    limits: {
      fileSize: 10 * 1024 * 1024, // 10MB
    },
  });

  // Rate limiting
  await server.register(rateLimit, {
    max: 100,
    timeWindow: "1 minute",
    // Only rate limit the API, not static assets
    allowList: (request) => !request.url.startsWith("/api"),
  });

  // Health check route
  server.get("/health", async () => {
    return { status: "ok", timestamp: new Date().toISOString() };
  });

  // API routes
  server.get("/api/health", async () => {
    return { status: "ok", timestamp: new Date().toISOString() };
  });

  // Register all routes
  await registerRoutes(server);

  // Serve the built SPA (dist/ at the repo root) with an index.html fallback for client-side routes
  const staticDir = process.env.STATIC_DIR
    ? path.resolve(process.env.STATIC_DIR)
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../dist");
  if (fs.existsSync(path.join(staticDir, "index.html"))) {
    await server.register(fastifyStatic, { root: staticDir, wildcard: false, maxAge: "1h" });
    server.setNotFoundHandler((request, reply) => {
      const isApi = request.url.startsWith("/api") || request.url === "/health";
      const looksLikeFile = /\.[a-z0-9]+$/i.test(request.url.split("?")[0]);
      if (request.method !== "GET" || isApi || looksLikeFile) {
        return reply.status(404).send({ error: "Not found" });
      }
      return reply.header("Cache-Control", "no-cache").sendFile("index.html");
    });
  } else {
    server.log.info(`No SPA build found at ${staticDir}; serving API only`);
    // Fastify's own handler would log the full URL, tokens included
    server.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: "Not found" }));
  }

  // Error handler (must be registered last)
  server.setErrorHandler(errorHandler);

  return server;
}

// Start server
async function start() {
  try {
    const server = await buildServer();
    await server.listen({
      port: appConfig.port,
      host: "0.0.0.0",
    });
    console.log(`Server listening on http://localhost:${appConfig.port}`);
  } catch (err) {
    server.log.error(err);
    process.exit(1);
  }
}

start();

