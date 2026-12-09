// One sitemap per metro (build plan, technical SEO). Pages below their publish threshold are left out.
import type { APIRoute, GetStaticPaths } from "astro";
import { FORMAT_PAGES, PROBLEM_PAGES, THRESHOLDS, type Metro } from "../lib/config.ts";
import { getMetroTrainers, getMetros } from "../lib/data.ts";
import { FEATURES } from "../lib/features.ts";
import { costTable, hasFormat, hasSpecialty } from "../lib/trainers.ts";

export const getStaticPaths: GetStaticPaths = async () => (await getMetros()).map((metro) => ({ params: { metro: metro.slug }, props: { metro } }));

export const GET: APIRoute = async ({ props, site }) => {
  const metro = props.metro as Metro;
  const trainers = await getMetroTrainers(metro.slug);
  const urls: string[] = [];
  if (trainers.length >= THRESHOLDS.metroHub) urls.push(`/${metro.slug}/dog-trainers`);
  for (const p of PROBLEM_PAGES) {
    if (trainers.filter((t) => hasSpecialty(t, p.problem)).length >= THRESHOLDS.metroProblem) urls.push(`/${metro.slug}/${p.slug}`);
  }
  for (const p of FEATURES.GROWTH_PAGES ? FORMAT_PAGES : []) {
    if (trainers.filter((t) => hasFormat(t, p.format)).length >= THRESHOLDS.metroFormat) urls.push(`/${metro.slug}/${p.slug}`);
  }
  if (FEATURES.GROWTH_PAGES && costTable(trainers).pricedTrainers >= THRESHOLDS.metroCost) urls.push(`/${metro.slug}/dog-training-cost`);
  for (const t of trainers) urls.push(`/trainers/${t.slug}`);
  const base = site ?? new URL("https://example.com");
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${new URL(u, base).href}</loc></url>`).join("\n")}
</urlset>
`;
  return new Response(body, { headers: { "Content-Type": "application/xml" } });
};
