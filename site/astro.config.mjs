import { defineConfig } from "astro/config";

// Static output: pages are pre-rendered and rebuilt daily or on demand after ops edits.
// Server code (intake API) lives in ../functions as Cloudflare Pages Functions.
export default defineConfig({
  site: process.env.SITE_URL || "https://example.com",
  output: "static",
  trailingSlash: "never",
  build: { format: "file" },
});
