import http from "node:http";
import { appendFileSync } from "node:fs";
// Fake Supabase REST endpoint for testing the intake function locally (see README).
const log = process.argv[2] || ".wrangler/mock-supabase.jsonl";
import { mkdirSync } from "node:fs";
mkdirSync(".wrangler", { recursive: true });
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    appendFileSync(log, JSON.stringify({ method: req.method, url: req.url, auth: !!req.headers.authorization, body: body ? JSON.parse(body) : null }) + "\n");
    res.setHeader("content-type", "application/json");
    if (req.url.startsWith("/rest/v1/metros")) return res.end(JSON.stringify([{ id: "00000000-0000-4000-8000-000000000001" }]));
    if (req.url.startsWith("/rest/v1/intakes")) { res.statusCode = 201; return res.end(JSON.stringify([{ id: "11111111-1111-4111-8111-111111111111" }])); }
    res.statusCode = 404; res.end("[]");
  });
}).listen(54399, () => console.log("mock supabase on 54399"));
