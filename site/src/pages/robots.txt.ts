import type { APIRoute } from "astro";
import { usingSampleData } from "../lib/data.ts";

// Sample-data builds (local, previews) block all crawling.
export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL("https://example.com");
  const body = usingSampleData
    ? "User-agent: *\nDisallow: /\n"
    : `User-agent: *\nDisallow: /api/\nAllow: /\n\nSitemap: ${new URL("/sitemap.xml", base).href}\n`;
  return new Response(body, { headers: { "Content-Type": "text/plain" } });
};
