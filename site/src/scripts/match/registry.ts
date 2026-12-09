// The component registry for /match: one renderer per block name. Each renderer clones a <template>
// from match.astro and fills it with textContent only, so nothing from the server, the model or the
// owner is ever parsed as HTML. An unknown block name renders nothing.
// Buttons carry data-action attributes; main.ts handles them with one delegated listener, so the
// renderers stay free of closures and can be re-run at any time.
import { CREDENTIAL_TIERS } from "../../lib/config.ts";
import { answerLabel } from "../../lib/intake-labels.ts";
import { NOTICES, type Notice } from "../../lib/severity.ts";
import {
  answerLine, briefChips, consentText, currentNotices, filterChipRows, formatCount, guardAnswerLine, isAnswered,
  offerPuppyBasics, pickExplainer, severityFor, supplyCount,
  type BlockName, type Counts, type GuideSnippet, type Preview, type PreviewCard, type PreviewView,
} from "./planner.ts";
import {
  BITE_WHEN_CHOICES, BITE_WHO_CHOICES, DISTANCE_CHOICES, choicesFor, isVisible, questionById,
  type Choice, type Question, type QuestionId,
} from "./questions.ts";
import type { IntakeState, ParseResult } from "./state.ts";

export interface ChosenTrainer {
  name: string;
  initials: string;
  colour: string;
  photo: string | null;
  area: string;
  formats: string[];
}

/** Build-time data embedded in match.astro (#match-data). */
export interface MatchData {
  counts: Counts;
  chosenInfo: Record<string, ChosenTrainer>;
  explainers: Record<string, GuideSnippet>;
  metroName: string;
  metroSlug: string;
  siteName: string;
  aiSearch: boolean;
  reviews: boolean;
  growthPages: boolean;
  methodText: string;
}

export interface RenderCtx {
  state: IntakeState;
  preview: PreviewView;
  parse: ParseResult | null;
  data: MatchData;
  chosen: ChosenTrainer | null;
  liked: ReadonlySet<string>;
  /** The AI path: "We understood", "from your words" dots. */
  ai: boolean;
}

// ---- DOM helpers (textContent only).

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

/** A fresh copy of <template id="tpl-NAME">'s first element. */
export function tpl(name: string): HTMLElement | null {
  const t = document.getElementById(`tpl-${name}`);
  if (!(t instanceof HTMLTemplateElement)) return null;
  const first = t.content.firstElementChild;
  return first ? (first.cloneNode(true) as HTMLElement) : null;
}

export const slot = (root: ParentNode, name: string): HTMLElement | null => root.querySelector<HTMLElement>(`[data-slot="${name}"]`);

function fill(root: ParentNode, name: string, text: string): void {
  const s = slot(root, name);
  if (!s) return;
  s.textContent = text;
  s.hidden = !text;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const money = (n: number) => `$${n.toLocaleString("en-US")}`;
/** "Biscuit's" or "Your dog's". */
export const dogs = (name: string) => (name.trim() ? `${name.trim()}'s` : "Your dog's");

const DATE_FMT: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: "UTC" };
const shortDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", DATE_FMT);

function noticeNode(n: Notice): HTMLElement {
  return el("p", n.kind === "danger" ? "notice danger" : "notice", n.text);
}

// ---- Question rows.

export interface RowCtx {
  state: IntakeState;
  counts: Counts;
  methodText: string;
  folded: ReadonlySet<QuestionId>;
  /** Short-lived notes ("Up to 3", "Budget reset because the format changed"). */
  notes: ReadonlyMap<QuestionId, string>;
  errors: ReadonlyMap<QuestionId, string>;
  /** Show the fixed "you mentioned a bite or an injury" hint above the bite options. */
  biteHint: boolean;
  /** Add a Next button (AI path cards, where only a pointer tap moves on by itself). */
  next: boolean;
}

function pill(type: "radio" | "checkbox", name: string, field: string, choice: Choice, checked: boolean, opts: { sub?: string; dim?: boolean; row?: boolean } = {}): HTMLLabelElement {
  const label = el("label", `pill${opts.row ? " pill-row" : ""}${opts.dim ? " is-dim" : ""}`);
  const input = el("input", "pill-input");
  input.type = type;
  input.name = name;
  input.value = choice.value;
  input.checked = checked;
  input.dataset.field = field;
  const box = el("span", "pill-box");
  box.setAttribute("aria-hidden", "true");
  label.append(input, box, el("span", "pill-text", choice.label));
  if (opts.sub) label.append(el("span", "pill-sub", opts.sub));
  return label;
}

function pills(cls = ""): HTMLDivElement {
  return el("div", `pills${cls ? ` ${cls}` : ""}`);
}

/** The one-line answer a folded row shows. */
export function rowAnswer(id: QuestionId, s: IntakeState): string {
  const a = s.answers;
  switch (id) {
    case "problems": return a.problems.map((p) => answerLabel("problems", p)).join(", ");
    case "household": return a.household.map((h) => answerLabel("household", h)).join(", ");
    case "zip":
      if (!/^\d{5}$/.test(a.zip)) return "";
      return a.format === "virtual" ? `${a.zip} · online` : a.travel_miles ? `${a.zip} · up to ${a.travel_miles} miles` : a.zip;
    case "breed": return a.breed;
    case "dog_name": return a.dog_name;
    case "bite_detail": return "";
    case "budget": return isAnswered(a, "budget") ? answerLabel("budget", a.budget) : "";
    default: {
      const v = a[id];
      return v ? answerLabel(id, v) : "";
    }
  }
}

/** Whether a row has everything it asks for (optional rows count as answered). */
export function rowAnswered(id: QuestionId, s: IntakeState): boolean {
  const a = s.answers;
  switch (id) {
    case "zip": return isAnswered(a, "zip") && isAnswered(a, "travel_miles");
    case "breed": case "dog_name": case "bite_detail": return true;
    default: return isAnswered(a, id);
  }
}

function optionalTextRow(q: Question, scope: string, s: IntakeState): HTMLElement {
  const value = q.id === "breed" ? s.answers.breed : s.answers.dog_name;
  const d = el("details", "mx-opt");
  d.dataset.row = q.id;
  d.dataset.scope = scope;
  if (value) d.open = true;
  d.append(el("summary", "mx-opt-sum", q.id === "breed" ? "+ Add breed" : "+ Add your dog's name"));
  const label = el("label", "field mx-opt-field");
  label.append(el("span", "", q.title("")));
  const input = el("input");
  input.type = "text";
  input.name = `${scope}-${q.id}`;
  input.dataset.field = q.id;
  input.value = value;
  input.maxLength = q.id === "breed" ? 80 : 40;
  input.autocomplete = "off";
  input.spellcheck = false;
  if (q.id === "breed") input.setAttribute("list", "mx-breeds");
  if (q.id === "dog_name") input.setAttribute("autocapitalize", "words");
  label.append(input);
  if (q.hint) label.append(el("span", "mx-q-hint small", q.hint));
  d.append(label);
  return d;
}

/** One QuestionCard: the options, or the folded "✓ answer · Change" line. */
export function buildRow(id: QuestionId, scope: string, c: RowCtx): HTMLElement {
  const q = questionById(id);
  const s = c.state;
  const a = s.answers;
  if (q.kind === "text") return optionalTextRow(q, scope, s);

  const node = tpl("q") ?? el("fieldset");
  node.dataset.row = q.id;
  node.dataset.scope = scope;
  node.classList.add(`mx-q-${q.kind}`);
  const folded = c.folded.has(q.id) && rowAnswered(q.id, s);
  node.classList.toggle("is-folded", folded);
  fill(node, "title", q.title(a.dog_name.trim()));
  fill(node, "hint", q.hint ?? "");
  fill(node, "error", c.errors.get(q.id) ?? "");
  fill(node, "note", c.notes.get(q.id) ?? "");
  const answer = slot(node, "answer");
  if (answer) answer.textContent = rowAnswer(q.id, s);
  const change = slot(node, "change");
  if (change) {
    change.dataset.action = "unfold";
    change.dataset.row = q.id;
    change.setAttribute("aria-label", `Change: ${q.title(a.dog_name.trim())}`);
  }
  const foldedLine = slot(node, "folded");
  if (foldedLine) foldedLine.hidden = !folded;

  const body = slot(node, "body") ?? node;
  const name = `${scope}-${q.id}`;

  if (q.id === "bite" && c.biteHint) {
    // Fixed text driven by the risk enum, never the model's words, and nothing is ticked for the owner.
    // DRAFT: pending the advisor's sign-off with the other safety copy.
    body.append(el("p", "mx-hint-dashed", "You mentioned a bite or an injury. Please choose the answer that fits best."));
  }

  if (q.kind === "single" || q.kind === "multi") {
    const type = q.kind === "single" ? "radio" : "checkbox";
    const choices = choicesFor(q.id, a);
    const selected = (v: string) => (q.kind === "multi" ? (a[q.id as "problems" | "household"] as string[]).includes(v) : String(a[q.id as keyof typeof a] ?? "") === v);
    const optsFor = (ch: Choice) => {
      if (q.id !== "format") return { row: q.rows };
      // Static build-time supply for this format and the chosen problems: "list this", never "fit you".
      const n = ch.value === "any" ? supplyCount(c.counts, { ...a, format: "any" }) : formatCount(c.counts, a, ch.value);
      if (n === null) return {};
      return n > 0 ? { sub: `${n} list this` } : { sub: "we'll search by hand", dim: true };
    };
    if (q.id === "problems") {
      for (const group of ["Everyday training", "Behaviour"]) {
        const g = el("div", "pill-group");
        g.setAttribute("role", "group");
        g.setAttribute("aria-label", group);
        g.append(el("p", "pill-group-title", group));
        const wrap = pills();
        for (const ch of choices.filter((x) => x.group === group)) wrap.append(pill(type, name, q.id, ch, selected(ch.value)));
        g.append(wrap);
        body.append(g);
      }
    } else {
      const wrap = pills(q.rows ? "pills-rows" : q.id === "age" || q.id === "format" ? "pills-wide" : "");
      for (const ch of choices) wrap.append(pill(type, name, q.id, ch, selected(ch.value), optsFor(ch)));
      body.append(wrap);
    }
  }

  if (q.id === "zip") {
    const box = el("div", "mx-zip");
    const label = el("label", "field mx-zip-field");
    label.append(el("span", "", "ZIP code"));
    const input = el("input");
    input.type = "text";
    input.name = name;
    input.dataset.field = "zip";
    input.inputMode = "numeric";
    input.pattern = "[0-9]*";
    input.maxLength = 5;
    input.autocomplete = "postal-code";
    input.value = a.zip;
    label.append(input);
    box.append(label);
    if (a.format === "virtual") {
      box.append(el("p", "mx-virtual", "Online, so distance doesn't matter"));
    } else {
      const g = el("div", "mx-dist");
      g.setAttribute("role", "radiogroup");
      const t = el("p", "mx-sub-title", "How far will you travel, or let a trainer come?");
      t.id = `${name}-dist`;
      g.setAttribute("aria-labelledby", t.id);
      const wrap = pills();
      for (const ch of DISTANCE_CHOICES) wrap.append(pill("radio", `${name}-miles`, "travel_miles", ch, String(a.travel_miles ?? "") === ch.value));
      g.append(t, wrap);
      box.append(g);
    }
    body.append(box);
  }

  if (q.kind === "detail") {
    for (const [field, title, choices] of [["bite_who", "Who was bitten?", BITE_WHO_CHOICES], ["bite_when", "How recently?", BITE_WHEN_CHOICES]] as const) {
      const g = el("div", "mx-detail");
      g.setAttribute("role", "radiogroup");
      const t = el("p", "mx-sub-title", title);
      t.id = `${name}-${field}`;
      g.setAttribute("aria-labelledby", t.id);
      const wrap = pills();
      for (const ch of choices) wrap.append(pill("radio", `${name}-${field}`, field, ch, a[field] === ch.value));
      g.append(t, wrap);
      body.append(g);
    }
  }

  // Row extras that follow the answer.
  if (q.id === "onset" && a.onset === "sudden") body.append(noticeNode({ kind: "warn", text: NOTICES.vet }));
  if (q.id === "age" && offerPuppyBasics(a)) {
    const offer = el("button", "mx-soft", "+ Add puppy basics?");
    offer.type = "button";
    offer.dataset.action = "puppy";
    body.append(offer);
  }
  if (q.id === "method") {
    const d = el("details", "mx-explain");
    d.open = a.method === "not_sure";
    d.append(el("summary", "", "What's the difference?"), el("p", "small", c.methodText));
    body.append(d);
  }

  const actions = el("div", "mx-q-actions");
  if (q.id === "problems" && !c.next && a.problems.length && scope !== "sheet") {
    const b = el("button", "btn ghost sm", "Next question");
    b.type = "button";
    b.dataset.action = "fold";
    b.dataset.row = q.id;
    actions.append(b);
  }
  if (c.next) {
    const b = el("button", "btn sm", "Next");
    b.type = "button";
    b.dataset.action = "next";
    b.dataset.row = q.id;
    actions.append(b);
  }
  if (actions.childElementCount) body.append(actions);
  return node;
}

/** The safety check: bite (and its optional detail) and household, with the live notices under them. */
export function buildSafetyCard(scope: string, c: RowCtx, opts: { confirm: boolean; aiRisk: ParseResult["risk_flag"] | null }): HTMLElement {
  const node = tpl("safety") ?? el("section");
  node.dataset.scope = scope;
  fill(node, "title", `${dogs(c.state.answers.dog_name)} safety check`);
  const rows = slot(node, "rows") ?? node;
  for (const id of ["bite", "bite_detail", "household"] as const) {
    if (isVisible(questionById(id), c.state.answers)) rows.append(buildRow(id, scope, c));
  }
  const notices = slot(node, "notices");
  if (notices) {
    const a = c.state.answers;
    // Shown once both answers are in, from the same rules the server applies.
    if (a.bite && a.household.length) {
      for (const n of severityFor(c.state, opts.aiRisk).notices) if (n.kind === "danger") notices.append(noticeNode(n));
    }
  }
  const actions = slot(node, "actions");
  if (actions) {
    actions.hidden = !opts.confirm;
    if (opts.confirm) {
      const b = el("button", "btn", "Confirm and continue");
      b.type = "button";
      b.dataset.action = "safety-confirm";
      actions.append(b);
    }
  }
  return node;
}

// ---- The brief's blocks.

function answerHeader(ctx: RenderCtx): HTMLElement | null {
  const node = tpl("AnswerHeader");
  if (!node) return null;
  const modelLine = ctx.ai ? guardAnswerLine(ctx.parse?.answer_line) : null;
  fill(node, "kicker", ctx.ai ? "We understood:" : "Your request");
  fill(node, "line", modelLine ?? answerLine(ctx.state.answers));
  return node;
}

function safetyNotice(ctx: RenderCtx): HTMLElement | null {
  const notices = currentNotices(ctx.state, ctx.preview, ctx.parse);
  const node = tpl("SafetyNotice");
  if (!node || !notices.length) return null;
  const list = slot(node, "list") ?? node;
  for (const n of notices) list.append(noticeNode(n));
  return node;
}

function dogBrief(ctx: RenderCtx): HTMLElement | null {
  const node = tpl("DogBrief");
  if (!node) return null;
  fill(node, "title", `${dogs(ctx.state.answers.dog_name)} brief`);
  const list = slot(node, "chips") ?? node;
  const chips = briefChips(ctx.state);
  let anyDescribed = false;
  for (const chip of chips) {
    const item = tpl("brief-chip");
    if (!item) continue;
    const button = item.querySelector("button") ?? item;
    button.dataset.action = "sheet";
    button.dataset.row = chip.row;
    button.dataset.key = `chip:${chip.row}`;
    fill(item, "k", chip.key);
    fill(item, "v", chip.value);
    const described = ctx.ai && chip.described;
    anyDescribed ||= described;
    const dot = slot(item, "dot");
    if (dot) dot.hidden = !described;
    button.setAttribute("aria-label", `${chip.key}: ${chip.value}${described ? " (from your words)" : ""}. Change`);
    list.append(item);
  }
  const key = slot(node, "dotkey");
  if (key) key.hidden = !anyDescribed;
  return node;
}

function skeleton(): HTMLElement | null {
  return tpl("MatchSkeleton");
}

function previewData(ctx: RenderCtx): Preview | null {
  return ctx.preview.status === "ok" ? ctx.preview.data : null;
}

function card(c: PreviewCard, ctx: RenderCtx, pin: string): HTMLElement | null {
  const node = tpl("card");
  if (!node) return null;
  node.dataset.ref = c.ref;
  fill(node, "pin", pin);
  // Anonymous cards lead with what the trainer is; a named card leads with the business.
  fill(node, "name", c.name ?? c.headline);
  fill(node, "headline", c.name ? c.headline : "");
  const avatar = slot(node, "avatar");
  if (avatar) {
    avatar.hidden = !c.name;
    if (c.name) {
      avatar.textContent = c.initials ?? c.name.slice(0, 1).toUpperCase();
      if (c.colour) avatar.style.background = c.colour;
    }
  }
  fill(node, "reason", c.reason);
  const facts = slot(node, "facts");
  if (facts) {
    const fact = (text: string, cls = "") => facts.append(el("li", `mx-fact${cls ? ` ${cls}` : ""}`, text));
    if (c.price) fact(`${c.price.text}${c.price.all_in ? ", all-in" : ""}${c.price.checked ? ` · checked ${c.price.checked}` : ""}`, "is-price");
    if (c.opening) {
      fact(c.opening.status === "accepting"
        ? `Taking new clients${c.opening.next_opening ? ` · next opening ${shortDate(c.opening.next_opening)}` : ""}`
        : "Waitlist", c.opening.status === "accepting" ? "is-open" : "");
    }
    if (c.credential) {
      const tier = c.credential.tier ? CREDENTIAL_TIERS[c.credential.tier]?.label : "";
      fact(`${c.credential.type}${tier ? ` · ${tier}` : ""}`, "is-cred");
    }
    if (ctx.data.reviews && c.outcomes) fact(`${c.outcomes.much_better_pct}% of ${c.outcomes.count} owners saw a big improvement`);
    facts.hidden = !facts.childElementCount;
  }
  const heart = slot(node, "heart");
  if (heart) {
    const on = ctx.liked.has(c.ref);
    heart.dataset.action = "heart";
    heart.dataset.ref = c.ref;
    heart.dataset.key = `heart:${c.ref}`;
    heart.setAttribute("aria-pressed", String(on));
  }
  return node;
}

/** The cards in the order shown: the requested trainer pinned first when they fit, then the engine's order. */
export function shownCards(p: Preview): { card: PreviewCard; pin: string }[] {
  const out: { card: PreviewCard; pin: string }[] = [];
  const req = p.requested;
  if (req?.card && (req.fit === "good" || req.fit === "check")) out.push({ card: req.card, pin: `We'll ask ${req.name} first` });
  for (const c of p.cards) if (!out.some((x) => x.card.ref === c.ref)) out.push({ card: c, pin: c.requested && req ? `We'll ask ${req.name} first` : "" });
  return out.slice(0, 3);
}

function matchCards(ctx: RenderCtx): HTMLElement | null {
  const p = previewData(ctx);
  const node = tpl("MatchCards");
  if (!p || !node) return null;
  const a = ctx.state.answers;
  fill(node, "title", a.format === "virtual" ? "Likely matches for online training" : `Likely matches near ${a.zip}`);
  const list = slot(node, "cards") ?? node;
  for (const { card: c, pin } of shownCards(p)) {
    const n = card(c, ctx, pin);
    if (n) list.append(n);
  }
  return node;
}

function countOnly(ctx: RenderCtx): HTMLElement | null {
  const p = previewData(ctx);
  const node = tpl("CountOnly");
  if (!p || !node) return null;
  const n = p.eligible_count ?? 0;
  let num = p.eligible_count !== null && n > 0 ? String(n) : "";
  let title: string;
  let text: string;
  if (p.location === "outside_metro") {
    num = "";
    title = `We're only in ${ctx.data.metroName} right now.`;
    text = "Send your request and we'll tell you when we reach you.";
  } else if (p.level === 3) {
    title = n > 0
      ? `${plural(n, "behaviour professional", "behaviour professionals")} near you ${plural(n, "works", "work")} with serious cases.`
      : "Our team will find a behaviour professional who works with serious cases.";
    text = n > 0 ? "Our team will brief one before they contact you." : "We'll search by hand and reply within 1 business day.";
  } else if (p.location === "unknown") {
    title = n > 0 ? `${plural(n, "trainer lists", "trainers list")} this.` : "We'll check distances by hand.";
    text = n > 0 ? "We'll check distances by hand." : "Our team will look for trainers near you and reply within 1 business day.";
  } else if (p.mode === "count" && n > 0) {
    title = `${plural(n, "trainer we've checked likely fits", "trainers we've checked likely fit")} your answers.`;
    text = "Our team picks your 3 by hand and emails them to you.";
  } else {
    num = "";
    title = "No trainer we've checked fits every answer yet.";
    text = "Our team can still search by hand, or you can widen your search.";
  }
  const numEl = slot(node, "n");
  if (numEl) {
    numEl.textContent = num;
    numEl.hidden = !num;
  }
  fill(node, "title", title);
  fill(node, "text", text);
  return node;
}

function supplyLineBlock(ctx: RenderCtx): HTMLElement | null {
  const node = tpl("SupplyLine");
  if (!node) return null;
  const n = supplyCount(ctx.data.counts, ctx.state.answers) ?? 0;
  fill(node, "text", ctx.chosen
    ? `We'll send your answers to ${ctx.chosen.name} first, so they know about your dog before they reply.`
    : n > 0
      ? `Good news: ${n} ${plural(n, "trainer", "trainers")} we've checked in ${ctx.data.metroName} ${plural(n, "works", "work")} on this. We'll pick the best 3 within your distance.`
      : "We'll search by hand for the right trainer and reply within 1 business day.");
  return node;
}

/** Whether a level-3 redirect away from the requested trainer is in force (changes consent and copy). */
export const isRedirected = (ctx: { preview: PreviewView }): boolean =>
  ctx.preview.status === "ok" && ctx.preview.data?.requested?.fit === "redirected";

function requestedFit(ctx: RenderCtx): HTMLElement | null {
  const req = previewData(ctx)?.requested;
  const node = tpl("RequestedTrainerFit");
  if (!req || !node) return null;
  node.dataset.fit = req.fit;
  const bite = ["skin_broken", "deep_repeated"].includes(ctx.state.answers.bite);
  const copy: Record<typeof req.fit, [string, string]> = {
    good: [`${req.name} looks like a good fit`, "We'll ask them first and confirm their openings and price."],
    check: [`We'll check with ${req.name} first`, "We'll confirm they can take your dog, and suggest up to 2 similar trainers if not."],
    not_fit: [`${req.name} may not be the right fit`, "We'll still pass on your request, and suggest up to 2 similar trainers who fit."],
    redirected: [
      "We'll match you with behaviour professionals",
      `${bite ? "Because of the bite history" : "Because of what you've told us"}, we'll match you with behaviour professionals instead of ${req.name}.`,
    ],
  };
  fill(node, "title", copy[req.fit][0]);
  fill(node, "text", copy[req.fit][1]);
  const reasons = slot(node, "reasons");
  if (reasons) {
    if (req.fit === "not_fit") for (const r of req.owner_reasons) reasons.append(el("li", "", r));
    reasons.hidden = !reasons.childElementCount;
  }
  return node;
}

function widenSearch(ctx: RenderCtx): HTMLElement | null {
  const p = previewData(ctx);
  const node = tpl("WidenSearch");
  if (!p || !node) return null;
  const none = p.eligible_count === 0;
  fill(node, "title", none ? "We'll search by hand" : "Want more options?");
  fill(node, "text", none
    ? `Our team will search by hand and reply within 1 business day.${p.widen.length ? " Or widen your search now:" : ""}`
    : "A small change brings in more trainers we've checked.");
  const buttons = slot(node, "buttons");
  if (buttons) {
    p.widen.forEach((w, i) => {
      const b = el("button", "mx-widen-btn", w.label);
      b.type = "button";
      b.dataset.action = "widen";
      b.dataset.i = String(i);
      b.dataset.key = `widen:${w.kind}`;
      buttons.append(b);
    });
    buttons.hidden = !p.widen.length;
  }
  return node;
}

const FILTER_KEYS: Partial<Record<QuestionId, string>> = { format: "Format", method: "Methods", zip: "Distance", timing: "Start", budget: "Budget" };

function filterChips(ctx: RenderCtx): HTMLElement | null {
  const node = tpl("FilterChips");
  if (!node) return null;
  const list = slot(node, "chips") ?? node;
  const a = ctx.state.answers;
  for (const row of filterChipRows(a)) {
    const value = row === "zip" ? (a.travel_miles ? `up to ${a.travel_miles} miles` : "") : rowAnswer(row, ctx.state);
    if (!value) continue;
    const b = el("button", "mx-fchip");
    b.type = "button";
    b.dataset.action = "sheet";
    b.dataset.row = row;
    b.dataset.key = `filter:${row}`;
    b.append(el("span", "mx-fchip-k", FILTER_KEYS[row] ?? ""), el("span", "mx-fchip-v", value));
    b.setAttribute("aria-label", `${FILTER_KEYS[row]}: ${value}. Change`);
    list.append(b);
  }
  return list.childElementCount ? node : null;
}

function costContext(ctx: RenderCtx): HTMLElement | null {
  const cost = previewData(ctx)?.cost;
  const node = tpl("CostContext");
  if (!cost || !node) return null;
  fill(node, "title", cost.label);
  fill(node, "range", `${money(cost.min)}–${money(cost.max)}`);
  fill(node, "typical", `typical ${money(cost.median)}`);
  // Only session prices are filtered to all-in on the server; program prices are whatever the trainer lists.
  fill(node, "text", `${cost.n} verified ${cost.unit === "session" ? "all-in session" : "program"} prices${cost.checked ? `, checked ${cost.checked}` : ""}.`);
  const marker = slot(node, "marker");
  if (marker) {
    const span = cost.max - cost.min;
    marker.style.left = `${span > 0 ? Math.round(((cost.median - cost.min) / span) * 100) : 50}%`;
  }
  return node;
}

const PROCESS_STEPS = [
  "Today: our team checks your likely matches with each trainer.",
  "Within 1 business day: an email with your 3, with prices, openings and why we picked each.",
  "Trainers usually reply within 48 hours. Who you work with is up to you.",
];

function explainer(ctx: RenderCtx): HTMLElement | null {
  const node = tpl("Explainer");
  if (!node) return null;
  const guide = pickExplainer(ctx.state.answers, ctx.data.explainers);
  const body = slot(node, "body") ?? node;
  if (guide) {
    fill(node, "summary", guide.title);
    body.append(el("p", "", guide.short));
    if (ctx.data.growthPages) {
      const link = el("a", "", "Read the full guide");
      link.href = `/guides/${guide.slug}`;
      body.append(link);
    }
  } else {
    fill(node, "summary", "What happens next");
    const list = el("ol", "mx-steps");
    for (const s of PROCESS_STEPS) list.append(el("li", "", s));
    body.append(list);
  }
  return node;
}

// The contact card is built once and kept: re-rendering the brief must never wipe what the owner typed.
export function createContactCard(): HTMLElement {
  return tpl("ContactCard") ?? el("section");
}

export function updateContactCard(node: HTMLElement, ctx: RenderCtx): void {
  const name = ctx.chosen?.name ?? null;
  const redirected = isRedirected(ctx);
  fill(node, "title", name && !redirected ? `Where should ${name} reach you?` : "Where should we send your matches?");
  fill(node, "consent", consentText(ctx.data.siteName, redirected ? null : name, redirected));
  const send = slot(node, "send");
  if (send && !send.hasAttribute("aria-busy")) send.textContent = sendLabel(ctx);
}

export const sendLabel = (ctx: { chosen: ChosenTrainer | null; preview: PreviewView }): string =>
  ctx.chosen && !isRedirected(ctx) ? `Send my request to ${ctx.chosen.name}` : "Send me my matches";

const RENDERERS: Record<BlockName, (ctx: RenderCtx) => HTMLElement | null> = {
  AnswerHeader: answerHeader,
  SafetyNotice: safetyNotice,
  DogBrief: dogBrief,
  MatchSkeleton: skeleton,
  MatchCards: matchCards,
  CountOnly: countOnly,
  SupplyLine: supplyLineBlock,
  RequestedTrainerFit: requestedFit,
  WidenSearch: widenSearch,
  FilterChips: filterChips,
  CostContext: costContext,
  Explainer: explainer,
  ContactCard: () => null, // the persistent node, placed by main.ts
};

/** Renders one block by name. Unknown names render nothing. */
export function renderBlock(name: string, ctx: RenderCtx): HTMLElement | null {
  if (!Object.hasOwn(RENDERERS, name)) return null;
  const node = RENDERERS[name as BlockName](ctx);
  if (node) node.dataset.block = name;
  return node;
}

/** A short line for screen readers as each block appears. */
export function blockAnnouncement(name: BlockName, ctx: RenderCtx): string {
  const p = previewData(ctx);
  switch (name) {
    case "SafetyNotice": return currentNotices(ctx.state, ctx.preview, ctx.parse).map((n) => n.text).join(" ");
    case "MatchCards": {
      const n = p ? shownCards(p).length : 0;
      return `${n} likely ${plural(n, "match", "matches")} shown.`;
    }
    case "CountOnly": return "Your likely matches: a count is shown.";
    case "SupplyLine": return "Your brief is ready.";
    case "RequestedTrainerFit": return "How your chosen trainer fits.";
    case "WidenSearch": return "Ways to widen your search.";
    case "CostContext": return "Local prices.";
    case "ContactCard": return "Where to send your matches.";
    default: return "";
  }
}

export const reducedMotion = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/**
 * Puts blocks on the page. With `animate`, they appear one after another (120 ms apart) and each is
 * announced; with reduced motion they appear at once.
 */
export function mount(container: HTMLElement, nodes: HTMLElement[], animate: boolean): void {
  const still = reducedMotion();
  nodes.forEach((n, i) => {
    if (animate && !still) {
      n.classList.add("mx-reveal");
      n.style.animationDelay = `${i * 120}ms`;
    }
  });
  container.replaceChildren(...nodes);
}
