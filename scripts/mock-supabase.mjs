// Fake Supabase REST endpoint for testing the Pages Functions locally (see README).
// Logs every request to .wrangler/mock-supabase.jsonl. Reads return trainers from the sample data
// by slug, other reads return []; writes return the row with an id; RPCs return null.
import http from "node:http";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const log = process.argv[2] || ".wrangler/mock-supabase.jsonl";
mkdirSync(".wrangler", { recursive: true });
const sample = JSON.parse(readFileSync(new URL("../site/src/data/sample.json", import.meta.url), "utf8"));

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
      if (table === "metros") return res.end(JSON.stringify([{ id: "00000000-0000-4000-8000-000000000001", slug: "austin-tx" }]));
      if (table === "trainers") {
        const slug = url.searchParams.get("slug")?.replace(/^eq\./, "");
        const rows = sample.trainers.filter((t) => !slug || t.slug === slug).map(({ id, slug, business_name, website, email, phone }) => ({ id, slug, business_name, website, email, phone }));
        return res.end(JSON.stringify(rows));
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
