// Sitemap index: site-wide pages plus one sitemap per metro.
import type { APIRoute } from "astro";
import { getMetros } from "../lib/data.ts";

export const GET: APIRoute = async ({ site }) => {
  const base = site ?? new URL("https://example.com");
  const maps = ["/sitemap-pages.xml", ...(await getMetros()).map((m) => `/sitemap-${m.slug}.xml`)];
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${maps.map((m) => `  <sitemap><loc>${new URL(m, base).href}</loc></sitemap>`).join("\n")}
</sitemapindex>
`;
  return new Response(body, { headers: { "Content-Type": "application/xml" } });
};
