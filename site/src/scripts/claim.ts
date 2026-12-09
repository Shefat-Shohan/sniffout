// Claim flow (/claim?trainer=<slug>): sign in, then prove you run the business by
// the email on file, a code on your website, or a call from our team.
import { $, api, busy, esc, requireSession, supabase, toast } from "./client.ts";

const root = $("#claim");
const slug = new URLSearchParams(location.search).get("trainer") ?? "";

async function main() {
  if (!slug) {
    root.innerHTML = `<p>Find your profile from the <a href="/portal">trainer portal</a>, then choose "Claim".</p>`;
    return;
  }
  const session = await requireSession(root, "First, sign in with your email. Use the email on your profile if you can: that's the fastest way to claim.");
  if (!session) return;
  const { data: t } = await supabase!.from("trainers").select("business_name,website,email").eq("slug", slug).maybeSingle();
  const name = t?.business_name ?? slug;
  root.innerHTML = `
    <h2 style="margin-top:0">Claim ${esc(name)}</h2>
    <p>You're signed in as <b>${esc(session.user.email)}</b>. Choose one way to show you run this business:</p>
    <div class="card" style="margin:12px 0"><h3>1. Email on file</h3>
      <p>Instant, if you signed in with the email on this profile.</p>
      <button class="btn" id="by-email">Claim with my email</button></div>
    <div class="card" style="margin:12px 0"><h3>2. Code on your website</h3>
      <p>We give you a short code. Put it anywhere on your homepage${t?.website ? ` (<a href="${esc(t.website)}" target="_blank" rel="nofollow noopener">${esc(t.website)}</a>)` : ""}, then press Check.</p>
      <div id="code-box"></div>
      <button class="btn secondary" id="get-code">Get my code</button></div>
    <div class="card" style="margin:12px 0"><h3>3. We call you</h3>
      <p>We'll call the business number we have on file during US business hours.</p>
      <label class="field"><span>Best number to reach you</span><input type="tel" id="phone" /></label>
      <button class="btn secondary" id="by-phone">Ask for a call</button></div>
    <p class="small muted">Something wrong on the profile, or want it removed? <a href="/trainer-request?trainer=${esc(slug)}">Tell us</a>.</p>`;

  const done = () => {
    toast("Profile claimed");
    location.href = "/portal";
  };
  $("#by-email").addEventListener("click", (e) => busy(e.target as HTMLButtonElement, async () => {
    const r = await api("/api/claim", { slug, method: "email" });
    if (r.status === "approved") done();
  }));
  $("#get-code").addEventListener("click", (e) => busy(e.target as HTMLButtonElement, async () => {
    const r = await api("/api/claim", { slug, method: "website_code" });
    $("#code-box").innerHTML = `<p>Your code: <code style="font-size:1.1rem">${esc(r.code)}</code></p>
      <p class="small">For example, add <code>&lt;meta name="directory-verify" content="${esc(r.code)}"&gt;</code> to your homepage, or paste the code into a footer.</p>
      <button class="btn" id="check-code">Check my website</button>`;
    $("#check-code").addEventListener("click", (ev) => busy(ev.target as HTMLButtonElement, async () => {
      const v = await api("/api/claim", { slug, method: "website_code", verify: true });
      if (v.status === "approved") done();
      else toast(v.error ?? "Not found yet", "error");
    }));
  }));
  $("#by-phone").addEventListener("click", (e) => busy(e.target as HTMLButtonElement, async () => {
    await api("/api/claim", { slug, method: "phone", contact: ($("#phone") as HTMLInputElement).value });
    root.innerHTML = `<p class="notice info">Thanks. We'll call you within 2 business days to confirm, then your profile will be ready in the <a href="/portal">portal</a>.</p>`;
  }));
}

main().catch((e) => (root.innerHTML = `<p class="notice danger">${esc(e.message)}</p>`));
