// Ops panel (/ops): intake queue with suggested matches, verification queue, moderation, claims,
// correction requests and gate metrics. All data goes through /api/ops/* (checked against ops_users).
import { $, $$, api, busy, date, esc, requireSession, signOut, toast } from "./client.ts";
import { SOURCE_LABELS, type Source } from "../lib/intake-labels.ts";

const root = $("#ops");
const TABS = ["Intakes", "Verify", "Reviews", "Claims", "Requests", "Stats"] as const;
type Tab = (typeof TABS)[number];

function shell(active: Tab) {
  root.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
      <nav class="tabs">${TABS.map((t) => `<a href="#${t.toLowerCase()}" class="${t === active ? "active" : ""}">${t}</a>`).join("")}</nav>
      <button class="linkbtn" id="signout">Sign out</button>
    </div>
    <div id="view">Loading…</div>`;
  $("#signout").onclick = signOut;
}

async function route() {
  const hash = location.hash.replace("#", "");
  const [tab, id] = hash.split("/");
  const active = (TABS.find((t) => t.toLowerCase() === tab) ?? "Intakes") as Tab;
  shell(active);
  const view = $("#view");
  try {
    if (active === "Intakes") await (id ? intakeDetail(view, id) : intakes(view));
    if (active === "Verify") await verify(view);
    if (active === "Reviews") await reviews(view);
    if (active === "Claims") await claims(view);
    if (active === "Requests") await requests(view);
    if (active === "Stats") await stats(view);
  } catch (e) {
    view.innerHTML = `<p class="notice danger">${esc((e as Error).message)}</p>`;
  }
}

const level = (n: number) => `<span class="chip ${n === 3 ? "warn" : "neutral"}">Level ${n}</span>`;
const ageHours = (iso: string) => (Date.now() - new Date(iso).getTime()) / 3_600_000;

async function intakes(view: HTMLElement) {
  const status = new URLSearchParams(location.search).get("status") ?? "new";
  const rows = await api<any[]>(`/api/ops/intakes?status=${status}`);
  view.innerHTML = `
    <p>${["new", "sent", "no_match"].map((s) => `<a href="?status=${s}#intakes" ${s === status ? 'style="font-weight:700"' : ""}>${s.replace("_", " ")}</a>`).join(" · ")}</p>
    <p class="small muted">Reply to every owner within 1 business day. Phone or text each trainer before you send them a lead.</p>
    <table class="data"><thead><tr><th>Received</th><th>Owner</th><th>Problems</th><th>Level</th><th>ZIP</th><th>Source</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${date(r.created_at)}${r.status === "new" && ageHours(r.created_at) > 20 ? ' <span class="chip warn">overdue</span>' : ""}</td>
      <td><a href="#intakes/${r.id}">${esc(r.owner_name ?? "(no name)")}</a></td><td>${esc((r.problems ?? []).join(", ").replace(/_/g, " "))}</td>
      <td>${level(r.severity_level)}${r.vet_note ? ' <span class="chip neutral">vet</span>' : ""}</td><td>${esc(r.zip)}</td><td class="small">${esc(r.traffic_source ?? "")} · ${esc(r.variant)}</td></tr>`).join("") || `<tr><td colspan="6">Nothing here.</td></tr>`}
    </tbody></table>`;
}

// Answers that didn't come from an owner's tap get a badge, so ops knows which ones to confirm.
const SOURCE_ROWS: Record<string, string[]> = {
  "Wants help with": ["problems"], "Bite history": ["bite"], "Lives with or visits": ["household"], Started: ["onset"],
  Dog: ["age", "weight"], Format: ["format"], Methods: ["method"], Budget: ["budget"], Location: ["travel_miles"], Start: ["timing"],
};
const sourceBadges = (row: string, sources: Record<string, Source>) =>
  [...new Set((SOURCE_ROWS[row] ?? []).map((f) => sources?.[f]).filter((s): s is Source => !!s && s !== "owner"))]
    .map((s) => ` <span class="chip neutral">${esc(SOURCE_LABELS[s] ?? s)}</span>`).join("");

type PreviewSeen = { shown: string[]; liked: string[]; unresolved: number; level: number | null; eligible: number | null } | null;
const previewMarks = (slug: string, p: PreviewSeen) =>
  !p ? "" : (p.shown.includes(slug) ? ' <span class="chip neutral">Shown to owner</span>' : "") + (p.liked.includes(slug) ? ' <span class="chip">Owner hearted</span>' : "");
const previewNote = (p: PreviewSeen) =>
  !p ? "" : `<p class="small muted">Before submitting, the owner saw ${p.shown.length + p.unresolved} likely match${p.shown.length + p.unresolved === 1 ? "" : "es"}${
    p.level ? ` (level ${p.level}, ${p.eligible ?? "?"} eligible then)` : ""}: ${esc(p.shown.join(", ") || "none we can still identify")}${
    p.unresolved ? ` and ${p.unresolved} no longer listed` : ""}. Hearted: ${esc(p.liked.join(", ") || "none")}. If your picks differ, say why in the notes.</p>`;

async function intakeDetail(view: HTMLElement, id: string) {
  const d = await api<any>(`/api/ops/intake?id=${encodeURIComponent(id)}`);
  const i = d.intake;
  const sent = i.status === "sent";
  view.innerHTML = `
    <p><a href="#intakes">← All intakes</a></p>
    <h2 style="margin-top:0">${esc(i.owner_name ?? "Owner")} ${level(i.severity_level)}</h2>
    <p>${esc(i.owner_email)}${i.owner_phone ? ` · ${esc(i.owner_phone)}` : ""} · received ${date(i.created_at)} · ${esc(i.traffic_source ?? "")}</p>
    ${i.answers?.severity_reasons?.length ? `<p class="notice">${esc(i.answers.severity_reasons.join("; "))}</p>` : ""}
    ${i.vet_note ? `<p class="notice">Sudden onset: the owner was told to book a vet check.</p>` : ""}
    ${i.answers?.requested_trainer ? `<p class="notice info">Came from the profile of <a href="/trainers/${esc(i.answers.requested_trainer)}" target="_blank">${esc(i.answers.requested_trainer)}</a>.</p>` : ""}
    ${!d.location_known ? `<p class="notice danger">ZIP ${esc(i.answers.zip)} isn't in zip_centroids, so distance filters are off. Check distances by hand.</p>` : ""}
    <table class="data">${d.summary.map(([k, v]: [string, string]) => `<tr><th>${esc(k)}</th><td>${esc(v)}${sourceBadges(k, d.sources)}</td></tr>`).join("")}</table>
    ${previewNote(d.preview)}

    ${sent ? `<h3>Sent</h3><ul>${i.matches.map((m: any) => `<li>${esc(m.trainers?.business_name)}: ${esc(m.reason_text)}${m.ops_note ? ` <span class="muted">(${esc(m.ops_note)})</span>` : ""}</li>`).join("")}</ul>` : `
    <h3>Suggested matches</h3>
    <p class="small muted">Ranked by the matching engine. Tick up to 3, edit the reason line, and note why you changed anything: the notes tune the weights.</p>
    ${d.widen.length ? `<p class="notice">Fewer than 3 eligible. Options: ${esc(d.widen.join("; "))}.</p>` : ""}
    <form id="send-form">
      <table class="data"><thead><tr><th></th><th>Trainer</th><th>Score</th><th>Reason line (max 90)</th><th>Why changed</th></tr></thead><tbody>
      ${d.eligible.map((s: any, k: number) => `<tr>
        <td><input type="checkbox" name="pick" value="${s.id}" ${k < 3 ? "checked" : ""}/></td>
        <td><a href="/trainers/${esc(s.slug)}" target="_blank">${esc(s.business_name)}</a>${previewMarks(s.slug, d.preview)}<br><span class="small muted">${s.distance_miles ?? "?"} mi · ${esc(s.plan)} · ${s.leads_this_month} leads this month${s.phone ? ` · ${esc(s.phone)}` : ""}</span></td>
        <td title="${esc(Object.entries(s.parts).map(([k, v]) => `${k} ${Math.round((v as number) * 100)}%`).join(", "))}">${s.score}</td>
        <td><input name="reason-${s.id}" value="${esc(s.reason_text)}" maxlength="90" style="width:100%"/></td>
        <td><input name="note-${s.id}" placeholder="optional" style="width:100%"/></td></tr>`).join("") || `<tr><td colspan="5">No eligible trainers.</td></tr>`}
      </tbody></table>
      <label class="field" style="margin-top:12px"><span>Note to the owner (optional)</span><textarea name="message" rows="2" style="width:100%"></textarea></label>
      <button class="btn" type="submit">Send matches</button>
      <button class="btn secondary" type="button" id="no-match">No good match: tell the owner</button>
    </form>
    <details style="margin-top:16px"><summary>Excluded trainers who list these problems (${d.excluded.length})</summary>
      <ul>${d.excluded.map((e: any) => `<li>${esc(e.business_name)}: ${esc(e.reasons.join("; "))}</li>`).join("")}</ul></details>`}`;

  if (sent) return;
  const form = $<HTMLFormElement>("#send-form");
  form.addEventListener("change", () => {
    const boxes = $$<HTMLInputElement>("input[name=pick]", form);
    if (boxes.filter((b) => b.checked).length > 3) (boxes.find((b) => b === document.activeElement) ?? boxes.reverse().find((b) => b.checked))!.checked = false;
  });
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const ids = f.getAll("pick").map(String);
    const picks = ids.map((tid) => {
      const s = d.eligible.find((x: any) => x.id === tid);
      return { trainer_id: tid, score: s?.score, reason_text: String(f.get(`reason-${tid}`) ?? ""), ops_note: String(f.get(`note-${tid}`) ?? "") };
    });
    busy($("button[type=submit]", form) as HTMLButtonElement, async () => {
      if (!picks.length) throw new Error("Tick at least one trainer.");
      if (!confirm(`Email ${picks.length} trainer(s) and the owner now? Did you phone or text each trainer first?`)) return;
      const r = await api<any>("/api/ops/send", { intake_id: id, picks, message: f.get("message") });
      toast(`Sent to ${r.sent_to.join(", ")}`);
      location.hash = "#intakes";
    });
  });
  $("#no-match").addEventListener("click", (e) => busy(e.target as HTMLButtonElement, async () => {
    const message = prompt("Message to the owner:", "We searched by hand and couldn't find a trainer who is a good fit near you right now. We'll keep looking and email you if one becomes available.");
    if (message === null) return;
    await api("/api/ops/no-match", { intake_id: id, message });
    toast("Owner told");
    location.hash = "#intakes";
  }));
}

async function verify(view: HTMLElement) {
  const rows = await api<any[]>("/api/ops/queue");
  view.innerHTML = `
    <p class="small muted">Draft profiles, most complete first. Confirm prices and openings by email first, then a call in US hours; check credentials in the public registries. Edit fields in Supabase Studio (set app.verify_method first), then publish here.</p>
    <table class="data"><thead><tr><th>Business</th><th>Metro</th><th>Complete</th><th>Pending extractions</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${esc(r.business_name)}</td><td>${esc(r.metro_slug)}</td><td>${r.completeness}/7</td><td>${r.pending_extractions}</td>
      <td><button class="btn" data-publish="${r.id}">Publish</button> <button class="linkbtn" data-hide="${r.id}">Hide</button></td></tr>`).join("") || `<tr><td colspan="5">Queue is empty.</td></tr>`}
    </tbody></table>`;
  $$<HTMLButtonElement>("[data-publish],[data-hide]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
    await api("/api/ops/publish", { trainer_id: b.dataset.publish ?? b.dataset.hide, status: b.dataset.publish ? "published" : "hidden" });
    await route();
  }, b.dataset.publish ? "Published (goes live at the next rebuild)" : "Hidden")));
}

async function reviews(view: HTMLElement) {
  const rows = await api<any[]>("/api/ops/reviews");
  view.innerHTML = `<p class="small muted">Publish every honest review about training, good or bad. Reject only spam, abuse, private details, or reviews about sitting or walking.</p>
    ${rows.map((r) => `<div class="card" style="margin:10px 0"><b>${esc(r.trainers?.business_name)}</b> · ${esc(r.verification)} · ${date(r.created_at)}<br>
      ${esc(String(r.problem_code).replace(/_/g, " "))}: <b>${esc(String(r.outcome).replace(/_/g, " "))}</b>, ${r.sessions ?? "?"} sessions, ${r.would_rehire ? "would rehire" : "would not rehire"}, value ${r.value_rating ?? "–"}/5
      ${r.text ? `<p>${esc(r.text)}</p>` : ""}
      <button class="btn" data-review="${r.id}" data-status="published">Publish</button> <button class="btn secondary" data-review="${r.id}" data-status="rejected">Reject</button></div>`).join("") || "<p>No reviews waiting.</p>"}`;
  $$<HTMLButtonElement>("[data-review]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
    await api("/api/ops/review", { id: b.dataset.review, status: b.dataset.status });
    await route();
  })));
}

async function claims(view: HTMLElement) {
  const rows = await api<any[]>("/api/ops/claims");
  view.innerHTML = `<p class="small muted">Phone claims: call the number on the business's Google or website listing (not only the one given), confirm they run the business, then approve.</p>
    <table class="data"><thead><tr><th>Business</th><th>Method</th><th>Callback</th><th>On file</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${esc(r.trainers?.business_name)}</td><td>${esc(r.method)}</td><td>${esc(r.contact ?? "")}</td><td class="small">${esc(r.trainers?.phone ?? "")}<br>${esc(r.trainers?.email ?? "")}</td>
      <td><button class="btn" data-claim="${r.id}" data-approve="1">Approve</button> <button class="btn secondary" data-claim="${r.id}">Reject</button></td></tr>`).join("") || `<tr><td colspan="5">No pending claims.</td></tr>`}
    </tbody></table>`;
  $$<HTMLButtonElement>("[data-claim]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
    await api("/api/ops/claim", { id: b.dataset.claim, approve: b.dataset.approve === "1" });
    await route();
  })));
}

async function requests(view: HTMLElement) {
  const rows = await api<any[]>("/api/ops/requests");
  view.innerHTML = `<p class="small muted">Handle every correction or removal within 2 business days.</p>
    ${rows.map((r) => `<div class="card" style="margin:10px 0"><b>${esc(r.kind)}</b> · ${esc(r.trainers?.business_name ?? "(no profile)")} · ${date(r.created_at)}${ageHours(r.created_at) > 40 ? ' <span class="chip warn">due</span>' : ""}<br>
      ${esc(r.name ?? "")} &lt;${esc(r.email)}&gt;<p>${esc(r.message)}</p>
      <textarea data-reply="${r.id}" rows="2" style="width:100%" placeholder="Reply to them (optional)"></textarea>
      <button class="btn" data-req="${r.id}" data-status="done">Done</button> <button class="btn secondary" data-req="${r.id}" data-status="rejected">Reject</button></div>`).join("") || "<p>No open requests.</p>"}`;
  $$<HTMLButtonElement>("[data-req]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
    const reply = ($(`[data-reply="${b.dataset.req}"]`) as HTMLTextAreaElement).value;
    await api("/api/ops/request", { id: b.dataset.req, status: b.dataset.status, reply });
    await route();
  })));
}

async function stats(view: HTMLElement) {
  const s = await api<any>("/api/ops/stats");
  const t = s.ai_search_test;
  view.innerHTML = `
    <h3>Gate checks (12 Feb)</h3>
    <div class="stats">
      <div class="stat"><b>${s.pilots.paid}</b><span>paid pilots (goal 5+)</span></div>
      <div class="stat"><b>${s.matches.replied_within_48h_pct ?? "–"}%</b><span>matched trainers replying within 48h (goal 70%+)</span></div>
      <div class="stat"><b>${s.matches.clients_won}</b><span>clients won from ${s.matches.sent} matches sent</span></div>
      <div class="stat"><b>${s.matches.consults}</b><span>consults held</span></div>
    </div>
    <p class="small muted">Cost per client won = ad spend ÷ clients won. Ad spend lives in Meta Ads Manager; update the Friday sheet from these numbers.</p>
    <h3>Intakes</h3>
    <p>${s.intakes.total} total · ${Object.entries(s.intakes.by_status).map(([k, v]) => `${esc(k)} ${v}`).join(" · ")}</p>
    <p class="small">By source: ${Object.entries(s.intakes.by_source).map(([k, v]) => `${esc(k)} ${v}`).join(" · ")}</p>
    <h3>AI search test</h3>
    <table class="data"><thead><tr><th>Variant</th><th>Started</th><th>Completed</th><th>Completion</th></tr></thead><tbody>
    ${["plain", "ai"].map((v) => `<tr><td>${v}</td><td>${t[v].started}</td><td>${t[v].completed}</td><td>${t[v].completion_pct ?? "–"}%</td></tr>`).join("")}</tbody></table>
    <h3>Pilots</h3><p>${s.pilots.signed} signed · ${Object.entries(s.pilots.by_offer).map(([k, v]) => `${esc(k)} ${v}`).join(" · ")}</p>`;
}

(async () => {
  const session = await requireSession(root, "Ops sign-in. Your account must be in the ops_users table.");
  if (!session) return;
  window.addEventListener("hashchange", route);
  await route();
})();
