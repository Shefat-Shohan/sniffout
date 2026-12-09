// Trainer portal (/portal): edit profile, prices, openings, credentials; leads; reviews; Pro plan.
// Reads and writes go straight to Supabase under row-level security; triggers stamp edits as trainer-sourced.
import { CREDENTIAL_TIERS, FORMATS, PROBLEMS, SCORECARD_ITEMS, PILOTS } from "../lib/config.ts";
import { FEATURES } from "../lib/features.ts";
import { $, $$, api, busy, date, esc, money, requireSession, signOut, supabase, toast } from "./client.ts";

const root = $("#portal");
const TOOLS = ["flat_collar", "harness", "head_halter", "slip_lead", "prong", "e_collar"];
const toolLabel = (t: string) => t.replace(/_/g, " ").replace("e collar", "e-collar");
const PRICE_ITEMS: [string, string][] = [["session", "Private session"], ["package", "Package"], ["group_course", "Group course"], ["board_and_train", "Board-and-train"], ["consult", "Consult"], ["travel", "Travel fee"]];
// Common credentials and their tier (spec draft). "Other" goes to ops to place.
const KNOWN_CREDENTIALS: [string, string, string][] = [
  ["CPDT-KA", "CCPDT", "A"], ["CPDT-KSA", "CCPDT", "A"], ["CBCC-KA", "CCPDT", "A"], ["IAABC CDBC", "IAABC", "A"], ["KPA CTP", "Karen Pryor Academy", "A"],
  ["Academy for Dog Trainers CTC", "Academy for Dog Trainers", "A"], ["CAAB", "Animal Behavior Society", "A"], ["DACVB (veterinary behaviorist)", "ACVB", "A"],
  ["Animal Behavior College", "Animal Behavior College", "B"], ["CATCH", "CATCH Canine Trainers Academy", "B"], ["Penn Foster", "Penn Foster", "B"],
  ["Victoria Stilwell Academy", "Victoria Stilwell Academy", "B"], ["Animal Behavior Institute", "Animal Behavior Institute", "B"],
  ["Pet first aid and CPR", "", "related"], ["Fear Free Certified", "Fear Free", "related"], ["AKC CGC Evaluator", "AKC", "related"],
];

let tid = "";
let account: any = null;
let trainer: any = null;

async function load() {
  const { data: acct } = await supabase!.from("trainer_accounts").select("id,trainer_id,plan,subscription_status,current_period_end,billing_interval").maybeSingle();
  account = acct;
  if (!acct) return renderUnclaimed();
  tid = acct.trainer_id;
  const { data, error } = await supabase!
    .from("trainers")
    .select("*, trainer_formats(format), trainer_specialties(problem_code,source), methods(*), credentials(*), prices(*), availability(*), bt_scorecards(items)")
    .eq("id", tid)
    .single();
  if (error) throw error;
  trainer = data;
  render();
}

const one = (v: any) => (Array.isArray(v) ? v[0] ?? null : v ?? null);
const isPro = () => account?.plan === "pro" && account?.subscription_status === "active";

function renderUnclaimed() {
  root.innerHTML = `
    <div class="card"><h2 style="margin-top:0">Find your profile</h2>
      <p>You're signed in, but haven't claimed a profile yet. Search for your business name.</p>
      <input type="text" id="q" placeholder="Business name" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:10px" />
      <ul id="results" style="padding-left:18px"></ul>
      <p class="small muted">Not listed? <a href="/trainer-request?kind=correction">Ask us to add you</a>.</p>
      <button class="btn secondary" id="signout">Sign out</button></div>`;
  $("#signout").onclick = signOut;
  let timer: number;
  $("#q").addEventListener("input", (e) => {
    clearTimeout(timer);
    const q = (e.target as HTMLInputElement).value.trim();
    timer = window.setTimeout(async () => {
      if (q.length < 3) return;
      const { data } = await supabase!.from("trainers").select("slug,business_name,base_area").ilike("business_name", `%${q.replace(/[%_]/g, "")}%`).limit(10);
      $("#results").innerHTML = (data ?? []).map((t) => `<li><a href="/claim?trainer=${esc(t.slug)}">${esc(t.business_name)}</a> <span class="muted">${esc(t.base_area)}</span></li>`).join("") || "<li>No matches</li>";
    }, 300);
  });
}

function render() {
  const t = trainer;
  const avail = one(t.availability);
  const methods = one(t.methods);
  const isBT = t.trainer_formats.some((f: any) => f.format === "board_and_train");
  root.innerHTML = `
    <div class="row" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
      <h1 style="margin:0">${esc(t.business_name)}</h1>
      <div><a href="/trainers/${esc(t.slug)}" target="_blank">View public profile</a> · <button class="linkbtn" id="signout">Sign out</button></div>
    </div>
    <p class="muted small">${FEATURES.PRO_PLAN ? `Plan: <b>${isPro() ? "Pro" : "Free"}</b> · ` : ""}Status: ${esc(t.publish_status)} · Changes you make are shown as "trainer-reported" with today's date until our team re-checks them.</p>
    <nav class="tabs">${["Openings", "Leads", "Profile", "Prices", "Credentials", ...(FEATURES.REVIEWS ? ["Reviews"] : []), ...(FEATURES.PRO_PLAN ? ["Plan"] : [])].map((x) => `<a href="#${x.toLowerCase()}">${x}</a>`).join("")}</nav>

    <section id="openings" class="card"><h2>Openings</h2>
      <p>Current: <b>${avail ? esc(avail.status) : "not set"}</b>${avail ? ` <span class="muted small">(checked ${date(avail.checked_in_at)})</span>` : ""}. Openings older than 45 days are hidden from owners.</p>
      <div class="options" style="grid-template-columns:repeat(3,1fr)">${["accepting", "waitlist", "full"].map((s) => `<button class="btn ${avail?.status === s ? "" : "secondary"}" data-avail="${s}">${{ accepting: "Accepting", waitlist: "Waitlist", full: "Full" }[s]}</button>`).join("")}</div>
      <label class="field" style="margin-top:12px"><span>Next opening (optional)</span><input type="date" id="next-opening" value="${esc(avail?.next_opening ?? "")}" /></label>
    </section>

    <section id="leads" class="card"><h2>Leads</h2><div id="leads-list">Loading…</div></section>

    <section id="profile" class="card"><h2>Profile</h2>
      <form id="profile-form" class="grid2">
        ${field("trainer_names", "Trainer names", t.trainer_names)}${field("base_area", "Area shown to owners", t.base_area)}
        ${field("website", "Website", t.website, "url")}${field("phone", "Phone", t.phone, "tel")}
        ${field("email", "Email for leads", t.email, "email")}${field("instagram", "Instagram", t.instagram)}
        ${field("service_radius_miles", "Travel radius (miles)", t.service_radius_miles, "number")}${field("years_in_business", "Years in business", t.years_in_business, "number")}
        <label class="field" style="grid-column:1/-1"><span>About (shown on your profile)</span><textarea name="bio" rows="4" maxlength="1200">${esc(t.bio ?? "")}</textarea></label>
        <label class="option"><input type="checkbox" name="liability_insurance" ${t.liability_insurance ? "checked" : ""}/> I carry business liability insurance</label>
        <div style="grid-column:1/-1"><button class="btn">Save profile</button></div>
      </form>
      <h3>Formats</h3>
      <div class="options two" id="formats">${FORMATS.map((f) => `<label class="option"><input type="checkbox" value="${f.code}" ${t.trainer_formats.some((x: any) => x.format === f.code) ? "checked" : ""}/>${esc(f.label)}</label>`).join("")}</div>
      <h3>Problems you work on</h3>
      <div class="options two" id="specialties">${PROBLEMS.map((p) => `<label class="option"><input type="checkbox" value="${p.code}" ${t.trainer_specialties.some((x: any) => x.problem_code === p.code) ? "checked" : ""}/>${esc(p.label)}</label>`).join("")}</div>
      <p class="small muted">Behaviour cases (bites, aggression) are only matched to trainers with reviews for that problem or an exam-based certification.</p>
      <button class="btn" id="save-skills">Save formats and problems</button>
      <h3>Methods</h3>
      <form id="methods-form">
        ${field("declared_approach", "Your approach, in a few words", methods?.declared_approach)}
        <div class="options two">${TOOLS.map((x) => `<label class="option"><input type="checkbox" name="tools" value="${x}" ${methods?.tools_used?.includes(x) ? "checked" : ""}/>${toolLabel(x)}</label>`).join("")}</div>
        <button class="btn" style="margin-top:10px">Save methods</button>
      </form>
      ${isBT ? scorecardForm(one(t.bt_scorecards)?.items ?? {}) : ""}
      ${FEATURES.PRO_PLAN ? `<h3>Photos ${isPro() ? "" : '<span class="chip warn">Pro</span>'}</h3>
      ${isPro() ? `<div id="photos">${(t.photos ?? []).map((u: string) => `<figure style="display:inline-block;margin:4px"><img src="${esc(u)}" width="120" height="90" style="object-fit:cover;border-radius:8px" alt=""/><br><button class="linkbtn" data-rmphoto="${esc(u)}">Remove</button></figure>`).join("")}</div>
        <input type="file" id="photo-file" accept="image/jpeg,image/png,image/webp" /> <span class="small muted">Up to 6 photos, 2 MB each.</span>` : `<p class="small muted">Pro profiles can show up to 6 photos.</p>`}` : ""}
    </section>

    <section id="prices" class="card"><h2>Prices</h2>
      <p class="small muted">Enter what the owner pays, including travel fees. We show each price with the date it was last confirmed.</p>
      <table class="data"><thead><tr><th>What</th><th>Price</th><th>Sessions / weeks</th><th>All-in</th><th></th></tr></thead><tbody>
      ${t.prices.map((p: any) => `<tr><td>${esc(p.label ?? p.item)}</td><td>${money(p.amount_cents)}</td><td>${p.sessions ?? p.program_weeks ?? ""}</td><td>${p.all_in ? "Yes" : "No"}</td><td><button class="linkbtn" data-delprice="${p.id}">Delete</button></td></tr>`).join("")}
      </tbody></table>
      <form id="price-form" class="grid2" style="margin-top:12px">
        <label class="field"><span>Type</span><select name="item">${PRICE_ITEMS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
        ${field("label", "Label (e.g. 60-minute session)", "")}
        ${field("amount", "Price in dollars", "", "number")}${field("count", "Sessions (package) or weeks (board-and-train)", "", "number")}
        <label class="option"><input type="checkbox" name="all_in" checked /> This is the full price the owner pays</label>
        <div><button class="btn">Add price</button></div>
      </form>
    </section>

    <section id="credentials" class="card"><h2>Credentials</h2>
      <ul>${t.credentials.map((c: any) => `<li>${esc(c.type)} <span class="muted">(${esc(CREDENTIAL_TIERS[c.tier]?.label ?? c.tier)})</span> · ${c.status === "verified" ? '<span class="verified">Verified</span>' : c.status === "submitted" ? "Proof submitted" : "Not verified"}${c.status !== "verified" ? ` · <button class="linkbtn" data-delcred="${c.id}">Remove</button>` : ""}</li>`).join("") || "<li>None yet</li>"}</ul>
      <form id="cred-form" class="grid2">
        <label class="field"><span>Credential</span><select name="type">${KNOWN_CREDENTIALS.map(([n]) => `<option>${esc(n)}</option>`).join("")}<option value="other">Other</option></select></label>
        ${field("other", "If other, its name", "")}${field("credential_id", "Certificate or member ID", "")}${field("year", "Year earned", "", "number")}
        <label class="field"><span>Proof (PDF or image, optional)</span><input type="file" name="proof" accept="application/pdf,image/*" /></label>
        <div><button class="btn">Add credential</button></div>
      </form>
      <p class="small muted">We check certifications against the issuer's public registry before marking them verified.</p>
    </section>

    ${FEATURES.REVIEWS ? `<section id="reviews" class="card"><h2>Reviews</h2><div id="reviews-list">Loading…</div></section>` : ""}

    ${FEATURES.PRO_PLAN ? `<section id="plan" class="card"><h2>Plan</h2>${planHtml()}</section>` : ""}
  `;
  wire();
  loadLeads();
  if (FEATURES.REVIEWS) loadReviews();
  if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
  const billing = new URLSearchParams(location.search).get("billing");
  if (billing === "success") toast("Thanks! Your Pro plan is active once Stripe confirms the payment.");
}

const field = (name: string, label: string, value: unknown, type = "text") =>
  `<label class="field"><span>${esc(label)}</span><input type="${type}" name="${name}" value="${esc(value ?? "")}" ${type === "number" ? 'min="0" step="1"' : ""}/></label>`;

function scorecardForm(items: Record<string, { value: string; status: string }>) {
  return `<h3>Board-and-train safety scorecard</h3>
    <p class="small muted">Shown on your profile as "self-reported" until we check it by phone or document.</p>
    <form id="scorecard-form" class="grid2">${SCORECARD_ITEMS.map((i) => `<label class="field"><span>${esc(i.label)}</span><input name="${i.code}" value="${esc(items[i.code]?.value ?? "")}" maxlength="120" /></label>`).join("")}
    <div><button class="btn">Save scorecard</button></div></form>`;
}

function planHtml() {
  if (isPro()) {
    return `<p>You're on <b>Pro</b>${account.billing_interval ? ` (billed ${account.billing_interval === "year" ? "yearly" : "monthly"})` : ""}${account.current_period_end ? `, renewing ${date(account.current_period_end)}` : ""}.</p>
      <p>Pro gives you a labelled "Featured" place on browse pages, a full profile with photos, review invitations and lead analytics. It never changes who owners are matched with.</p>
      <button class="btn secondary" id="manage-billing">Manage billing</button>`;
  }
  return `<p>You're on the <b>Free</b> plan: a claimed profile and up to ${PILOTS.freeLeadsPerMonth} matched leads a month.</p>
    <p><b>Pro: $${PILOTS.proMonthly} a month or $390 a year</b> ($29 a month for the first 50 trainers in each metro). Unlimited matched leads, a "Featured" label on browse pages, photos, and lead analytics. Matching is always on fit, never on plan.</p>
    <button class="btn" data-checkout="month">Go Pro monthly</button> <button class="btn secondary" data-checkout="year">Go Pro yearly</button>`;
}

function wire() {
  $("#signout").onclick = signOut;

  $$<HTMLButtonElement>("[data-avail]").forEach((b) =>
    b.addEventListener("click", () => busy(b, async () => {
      const next = ($("#next-opening") as HTMLInputElement).value || null;
      const { error } = await supabase!.from("availability").upsert({ trainer_id: tid, status: b.dataset.avail, next_opening: next, checked_in_at: new Date().toISOString(), source: "trainer" });
      if (error) throw error;
      await load();
    }, "Openings updated")),
  );

  $("#profile-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const num = (k: string) => (f.get(k) ? Number(f.get(k)) : null);
    const str = (k: string) => (String(f.get(k) ?? "").trim() || null);
    busy($("button", e.target as HTMLElement) as HTMLButtonElement, async () => {
      const { error } = await supabase!.from("trainers").update({
        trainer_names: str("trainer_names"), base_area: str("base_area"), website: str("website"), phone: str("phone"), email: str("email"),
        instagram: str("instagram"), service_radius_miles: num("service_radius_miles"), years_in_business: num("years_in_business"),
        bio: str("bio"), liability_insurance: f.get("liability_insurance") === "on",
      }).eq("id", tid);
      if (error) throw error;
    }, "Profile saved");
  });

  $("#save-skills").addEventListener("click", (e) => busy(e.target as HTMLButtonElement, async () => {
    const want = (sel: string) => $$<HTMLInputElement>(`${sel} input:checked`).map((i) => i.value);
    const formats = want("#formats");
    const specs = want("#specialties");
    if (!formats.length || !specs.length) throw new Error("Choose at least one format and one problem.");
    await syncSet("trainer_formats", "format", trainer.trainer_formats.map((x: any) => x.format), formats);
    await syncSet("trainer_specialties", "problem_code", trainer.trainer_specialties.map((x: any) => x.problem_code), specs);
    await load();
  }, "Formats and problems saved"));

  $("#methods-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    busy(null, async () => {
      const { error } = await supabase!.from("methods").upsert({ trainer_id: tid, declared_approach: String(f.get("declared_approach") ?? "").trim() || null, tools_used: f.getAll("tools").map(String) });
      if (error) throw error;
    }, "Methods saved");
  });

  document.getElementById("scorecard-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const old = one(trainer.bt_scorecards)?.items ?? {};
    const items: Record<string, unknown> = {};
    for (const i of SCORECARD_ITEMS) {
      const v = String(f.get(i.code) ?? "").trim();
      if (!v) continue;
      // An unchanged verified item stays verified; anything edited goes back to self-reported.
      items[i.code] = { value: v, status: old[i.code]?.value === v ? old[i.code].status : "self_reported" };
    }
    busy(null, async () => {
      const { error } = await supabase!.from("bt_scorecards").upsert({ trainer_id: tid, items, updated_at: new Date().toISOString() });
      if (error) throw error;
    }, "Scorecard saved");
  });

  $("#price-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const item = String(f.get("item"));
    const amount = Math.round(Number(f.get("amount")) * 100);
    const count = f.get("count") ? Number(f.get("count")) : null;
    busy(null, async () => {
      if (!(amount >= 0) || !f.get("amount")) throw new Error("Enter a price.");
      const { error } = await supabase!.from("prices").insert({
        trainer_id: tid, item, label: String(f.get("label") ?? "").trim() || null, amount_cents: amount,
        sessions: item === "board_and_train" ? null : count, program_weeks: item === "board_and_train" ? count : null,
        all_in: f.get("all_in") === "on", source: "trainer",
      });
      if (error) throw error;
      await load();
    }, "Price added");
  });
  $$<HTMLButtonElement>("[data-delprice]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
    const { error } = await supabase!.from("prices").delete().eq("id", b.dataset.delprice!);
    if (error) throw error;
    await load();
  }, "Price removed")));

  $("#cred-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement);
    const pick = String(f.get("type"));
    const known = KNOWN_CREDENTIALS.find(([n]) => n === pick);
    const type = known ? known[0] : String(f.get("other") ?? "").trim();
    busy(null, async () => {
      if (!type) throw new Error("Name the credential.");
      let proof_path: string | null = null;
      const file = f.get("proof") as File | null;
      if (file && file.size) {
        if (file.size > 5_000_000) throw new Error("Proof files must be under 5 MB.");
        proof_path = `${tid}/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
        const up = await supabase!.storage.from("credential-proofs").upload(proof_path, file);
        if (up.error) throw up.error;
      }
      const { error } = await supabase!.from("credentials").insert({
        trainer_id: tid, type, issuer: known?.[1] || null, credential_id: String(f.get("credential_id") ?? "").trim() || null,
        year: f.get("year") ? Number(f.get("year")) : null, tier: known?.[2] ?? "related", status: proof_path ? "submitted" : "unverified",
        source: "trainer", proof_path,
      });
      if (error) throw error;
      await load();
    }, "Credential added. We'll check it against the issuer's registry.");
  });
  $$<HTMLButtonElement>("[data-delcred]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
    const { error } = await supabase!.from("credentials").delete().eq("id", b.dataset.delcred!);
    if (error) throw error;
    await load();
  })));

  document.getElementById("photo-file")?.addEventListener("change", (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    busy(null, async () => {
      if (file.size > 2_000_000) throw new Error("Photos must be under 2 MB.");
      if ((trainer.photos ?? []).length >= 6) throw new Error("You can show up to 6 photos.");
      const path = `${tid}/${Date.now()}-${file.name.replace(/[^\w.-]/g, "_")}`;
      const up = await supabase!.storage.from("trainer-photos").upload(path, file);
      if (up.error) throw up.error;
      const url = supabase!.storage.from("trainer-photos").getPublicUrl(path).data.publicUrl;
      const { error } = await supabase!.from("trainers").update({ photos: [...(trainer.photos ?? []), url] }).eq("id", tid);
      if (error) throw error;
      await load();
    }, "Photo added");
  });
  $$<HTMLButtonElement>("[data-rmphoto]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
    const { error } = await supabase!.from("trainers").update({ photos: (trainer.photos ?? []).filter((u: string) => u !== b.dataset.rmphoto) }).eq("id", tid);
    if (error) throw error;
    await load();
  })));

  $$<HTMLButtonElement>("[data-checkout]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
    const { url } = await api<{ url: string }>("/api/billing/checkout", { interval: b.dataset.checkout });
    location.href = url;
  })));
  document.getElementById("manage-billing")?.addEventListener("click", (e) => busy(e.target as HTMLButtonElement, async () => {
    const { url } = await api<{ url: string }>("/api/billing/portal", {});
    location.href = url;
  }));
}

async function syncSet(table: string, col: string, have: string[], want: string[]) {
  const add = want.filter((x) => !have.includes(x));
  const del = have.filter((x) => !want.includes(x));
  if (add.length) {
    const { error } = await supabase!.from(table).insert(add.map((v) => ({ trainer_id: tid, [col]: v, source: "trainer" })));
    if (error) throw error;
  }
  if (del.length) {
    const { error } = await supabase!.from(table).delete().eq("trainer_id", tid).in(col, del);
    if (error) throw error;
  }
}

async function loadLeads() {
  const { data, error } = await supabase!
    .from("matches")
    .select("id,reason_text,sent_at,trainer_replied_at,consult_happened,client_won,intakes(owner_name,owner_email,owner_phone,answers,severity_level,created_at)")
    .eq("trainer_id", tid)
    .not("sent_at", "is", null)
    .order("sent_at", { ascending: false })
    .limit(100);
  const el = $("#leads-list");
  if (error) return (el.textContent = error.message);
  if (!data?.length) return (el.innerHTML = `<p class="muted">No leads yet. We email you as soon as an owner is matched with you.</p>`);
  const replied = data.filter((m: any) => m.trainer_replied_at);
  const hours = replied.map((m: any) => (new Date(m.trainer_replied_at).getTime() - new Date(m.sent_at).getTime()) / 3_600_000).sort((a, b) => a - b);
  const med = hours.length ? hours[Math.floor(hours.length / 2)] : null;
  el.innerHTML = `
    <div class="stats">
      <div class="stat"><b>${data.length}</b><span>leads received</span></div>
      <div class="stat"><b>${med === null ? "–" : med < 1 ? "<1h" : `${Math.round(med)}h`}</b><span>typical reply time</span></div>
      <div class="stat"><b>${data.filter((m: any) => m.consult_happened).length}</b><span>consults</span></div>
      <div class="stat"><b>${data.filter((m: any) => m.client_won).length}</b><span>became clients</span></div>
    </div>
    ${data.map((m: any) => {
      const i = Array.isArray(m.intakes) ? m.intakes[0] : m.intakes;
      const a = i?.answers ?? {};
      return `<div class="card" style="margin:10px 0">
        <div class="row" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">
          <div><b>${esc(i?.owner_name ?? "Owner")}</b> · <a href="mailto:${esc(i?.owner_email)}">${esc(i?.owner_email)}</a>${i?.owner_phone ? ` · ${esc(i.owner_phone)}` : ""}<br>
          <span class="small muted">Sent ${date(m.sent_at)} · ZIP ${esc(a.zip)} · ${esc((a.problems ?? []).join(", ").replace(/_/g, " "))}${i?.severity_level === 3 ? " · <b>serious case</b>" : ""}</span></div>
          <div>
            ${m.trainer_replied_at ? `<span class="chip">Replied ${date(m.trainer_replied_at)}</span>` : `<button class="btn" data-lead="${m.id}" data-field="trainer_replied_at">I've replied</button>`}
            ${m.consult_happened ? '<span class="chip">Consult held</span>' : `<button class="btn secondary" data-lead="${m.id}" data-field="consult_happened">Consult held</button>`}
            ${m.client_won ? '<span class="chip">Client</span>' : `<button class="btn secondary" data-lead="${m.id}" data-field="client_won">Became a client</button>`}
          </div>
        </div></div>`;
    }).join("")}`;
  $$<HTMLButtonElement>("[data-lead]").forEach((b) => b.addEventListener("click", () => busy(b, async () => {
    const value = b.dataset.field === "trainer_replied_at" ? new Date().toISOString() : true;
    const { error } = await supabase!.from("matches").update({ [b.dataset.field!]: value }).eq("id", b.dataset.lead!);
    if (error) throw error;
    await loadLeads();
  }, "Thanks, saved")));
}

async function loadReviews() {
  const [{ data: reviews }, { data: invites }] = await Promise.all([
    supabase!.from("reviews").select("problem_code,outcome,would_rehire,text,verification,status,created_at").eq("trainer_id", tid).order("created_at", { ascending: false }),
    supabase!.from("review_invites").select("token").eq("trainer_id", tid).eq("kind", "trainer").limit(1),
  ]);
  const link = invites?.[0] ? `${location.origin}/review?t=${invites[0].token}` : null;
  $("#reviews-list").innerHTML = `
    ${link ? `<p>Send this link to past clients. Their reviews show as "invited by the trainer".</p>
      <p><input readonly value="${esc(link)}" style="width:100%;padding:8px;border:1px solid var(--line);border-radius:8px" onclick="this.select()"/></p>` : ""}
    <p class="small muted">Reviews are about training only. We publish every honest review, good or bad, after a quick check; never offer rewards for positive reviews.</p>
    <ul>${(reviews ?? []).map((r: any) => `<li>${esc(String(r.problem_code ?? "").replace(/_/g, " "))}: <b>${esc(String(r.outcome).replace(/_/g, " "))}</b> · ${esc(r.verification)} · ${esc(r.status)} · ${date(r.created_at)}${r.text ? `<br><span class="small">${esc(r.text)}</span>` : ""}</li>`).join("") || "<li>No reviews yet.</li>"}</ul>`;
}

(async () => {
  const session = await requireSession(root, "Sign in to manage your profile, openings and leads.");
  if (!session) return;
  root.innerHTML = "Loading…";
  try {
    await load();
  } catch (e) {
    root.innerHTML = `<p class="notice danger">${esc((e as Error).message)}</p>`;
  }
})();
