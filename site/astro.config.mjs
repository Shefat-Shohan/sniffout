import { defineConfig } from "astro/config";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Pages whose feature switch is off (src/lib/features.ts) render with this marker; the build then
// deletes them, so they 404 instead of existing unlinked. Dynamic routes skip such pages themselves.
const MARKER = 'name="feature-off"';

function featureSwitches() {
  return {
    name: "feature-switches",
    hooks: {
      "astro:build:done": ({ dir, logger }) => {
        const root = fileURLToPath(dir);
        const walk = (d) =>
          readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".html") ? [join(d, e.name)] : []));
        const removed = walk(root).filter((f) => readFileSync(f, "utf8").includes(MARKER));
        for (const f of removed) rmSync(f);
        if (removed.length) logger.info(`Feature switches: removed ${removed.length} page(s) for features that are off`);
      },
    },
  };
}

// Static output: pages are pre-rendered and rebuilt daily or on demand after ops edits.
// Server code lives in ../functions as Cloudflare Pages Functions.
export default defineConfig({
  site: process.env.SITE_URL || "https://example.com",
  output: "static",
  trailingSlash: "never",
  build: { format: "file" },
  integrations: [featureSwitches()],
});
