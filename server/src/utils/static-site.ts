import path from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";

/** Serves the built web app, with index.html as the fallback for its client-side routes. */
export async function registerStaticSite(server: FastifyInstance, staticDir: string): Promise<void> {
  await server.register(fastifyStatic, {
    root: staticDir,
    wildcard: false,
    maxAge: "1h",
    // Set here because the plugin's own header replaces one set before sendFile
    setHeaders: (reply, filePath) => {
      const file = path.relative(staticDir, filePath);
      // index.html names the current files, so an old copy would keep running the previous version after a deploy
      if (file === "index.html") reply.header("Cache-Control", "no-cache");
      // Vite puts a hash of the content in these names
      else if (file.startsWith(`assets${path.sep}`)) reply.header("Cache-Control", "public, max-age=31536000, immutable");
    },
  });
  server.setNotFoundHandler((request, reply) => {
    const isApi = request.url.startsWith("/api") || request.url === "/health";
    const looksLikeFile = /\.[a-z0-9]+$/i.test(request.url.split("?")[0]);
    if (request.method !== "GET" || isApi || looksLikeFile) {
      return reply.status(404).send({ error: "Not found" });
    }
    return reply.sendFile("index.html");
  });
}
