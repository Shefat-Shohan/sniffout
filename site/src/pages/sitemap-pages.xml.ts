import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { THRESHOLDS } from "../lib/config.ts";
import { getMetroTrainers, getMetros } from "../lib/data.ts";
import { costTable } from "../lib/trainers.ts";
import { FEATURES } from "../lib/features.ts";

export const GET: APIRoute = async ({ site }) => {
  const base = site ?? new URL("https://example.com");
  const urls = ["/", "/match", "/for-trainers", "/about"];
  // Guides and explainers only once an advisor has reviewed them (noindex until then).
  const guides = FEATURES.GROWTH_PAGES ? (await getCollection("guides")).filter((g) => g.data.reviewed) : [];
  const creds = FEATURES.GROWTH_PAGES ? (await getCollection("credentials")).filter((c) => c.data.reviewed) : [];
  urls.push(...guides.map((g) => `/guides/${g.id}`), ...creds.map((c) => `/credentials/${c.id}`));
  if (guides.length || creds.length) urls.push("/guides");
  // National cost report: same rule as its page (3+ metros past the cost-page threshold).
  const metros = await getMetros();
  const ready = (await Promise.all(metros.map(async (m) => costTable(await getMetroTrainers(m.slug)).pricedTrainers >= THRESHOLDS.metroCost))).filter(Boolean).length;
  if (FEATURES.GROWTH_PAGES && ready >= 3) urls.push("/dog-training-cost");
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${new URL(u, base).href}</loc></url>`).join("\n")}
</urlset>
`;
  return new Response(body, { headers: { "Content-Type": "application/xml" } });
};
