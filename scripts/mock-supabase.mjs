// Fake Supabase REST endpoint for testing the Pages Functions locally (see README).
// Logs every request to .wrangler/mock-supabase.jsonl. Reads return metros, trainers from the sample
// data (slim by slug, or whole rows for the candidate loader) and a few ZIP centroids; other reads
// return []; writes return the row with an id; RPCs return null.
import http from "node:http";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const log = process.argv[2] || ".wrangler/mock-supabase.jsonl";
mkdirSync(".wrangler", { recursive: true });
const sample = JSON.parse(readFileSync(new URL("../site/src/data/sample.json", import.meta.url), "utf8"));

const METROS = [
  { id: "00000000-0000-4000-8000-000000000001", slug: "austin-tx" },
  { id: "00000000-0000-4000-8000-000000000002", slug: "denver-co" },
];
// A few ZIP centroids for the /match preview demo. 80202 is Denver (the out-of-area note); any other
// ZIP returns no row, which shows the unknown-location, count-only path.
const ZIPS = {
  "78701": [30.2711, -97.7437], "78702": [30.2639, -97.7143], "78703": [30.293, -97.767], "78704": [30.243, -97.765],
  "78723": [30.304, -97.6855], "78731": [30.347, -97.767], "78745": [30.207, -97.795], "78748": [30.17, -97.823],
  "78759": [30.403, -97.752], "78613": [30.505, -97.82], "78660": [30.438, -97.62], "78664": [30.513, -97.67],
  "80202": [39.753, -104.999],
};
// PostgREST filters look like ?slug=eq.austin-tx.
const eqParam = (url, key) => url.searchParams.get(key)?.replace(/^eq\./, "") || null;

http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    let parsed = null;
    try { parsed = body ? JSON.parse(body) : null; } catch { parsed = body; }
    appendFileSync(log, JSON.stringify({ method: req.method, url: req.url, auth: !!req.headers.authorization, body: parsed }) + "\n");
    res.setHeader("content-type", "application/json");
    const url = new URL(req.url, "http://mock");
    const table = url.pathname.replace("/rest/v1/", "");
    if (table.startsWith("rpc/")) return res.end("null");
    if (req.method === "GET") {
      if (table === "metros") {
        const slug = eqParam(url, "slug");
        return res.end(JSON.stringify(METROS.filter((m) => !slug || m.slug === slug)));
      }
      if (table === "trainers") {
        const slug = eqParam(url, "slug");
        // The candidate loader (functions/_lib/candidates.ts) asks for the nested tables: give it whole
        // sample rows. Sample rows carry metro_slug, not metro_id, so map the id back, or Denver trainers
        // would show up in Austin previews. trainer_accounts is empty, so every trainer is on the free plan
        // with 0 leads (GET matches stays []).
        if ((url.searchParams.get("select") ?? "").includes("trainer_formats")) {
          const status = eqParam(url, "publish_status");
          const metro = METROS.find((m) => m.id === eqParam(url, "metro_id"));
          const rows = sample.trainers
            .filter((t) => (!slug || t.slug === slug) && (!status || t.publish_status === status) && (!eqParam(url, "metro_id") || t.metro_slug === metro?.slug))
            .map((t) => ({ ...t, metro_id: METROS.find((m) => m.slug === t.metro_slug)?.id ?? null, trainer_accounts: [] }));
          return res.end(JSON.stringify(rows));
        }
        const rows = sample.trainers.filter((t) => !slug || t.slug === slug).map(({ id, slug, business_name, website, email, phone }) => ({ id, slug, business_name, website, email, phone }));
        return res.end(JSON.stringify(rows));
      }
      if (table === "zip_centroids") {
        const zip = eqParam(url, "zip");
        const point = ZIPS[zip];
        return res.end(JSON.stringify(point ? [{ zip, lat: point[0], lng: point[1] }] : []));
      }
      return res.end("[]");
    }
    if (req.method === "POST") {
      res.statusCode = 201;
      const rows = (Array.isArray(parsed) ? parsed : [parsed]).map((r) => ({ id: randomUUID(), ...r }));
      return res.end(JSON.stringify(rows));
    }
    res.statusCode = 204;
    res.end();
  });
}).listen(54399, () => console.log("mock supabase on 54399"));
