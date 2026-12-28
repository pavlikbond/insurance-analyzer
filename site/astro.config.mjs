import { defineConfig } from "astro/config";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";

// SITE_URL is the public marketing URL (needed for the sitemap and canonical/OpenGraph URLs).
const site = process.env.SITE_URL || "http://localhost:4321";

export default defineConfig({
  site,
  integrations: [sitemap()],
  vite: { plugins: [tailwindcss()] },
});
