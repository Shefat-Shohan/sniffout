// Boots /match: picks the path, shows one screen at a time (one browser history entry each), folds
// answered rows on pointer taps, calls /api/parse-intake and /api/match-preview, and submits to
// /api/intake. The rules live in planner.ts and state.ts; the blocks are drawn by registry.ts.
//
// Neither service is needed for the form to work. A missing, slow or switched-off parse sends the
// owner to the quick questions; a missing, slow or switched-off preview leaves the supply line; and
// submitting never depends on either.
import { BITE_DETAIL_FOR, OPTIONS, type RiskFlag } from "../../lib/intake-labels.ts";
import {
  ASIDE_BLOCKS, BITE_HINT_FLAGS, REQUIRED_FIELDS, SAFETY_FIRST_FLAGS, check, firstGap, gapOrder, messageFor, missingFields,
  planBlocks, readPreview, setSingle, setText, summaryRows, supplyCount, supplyLine, toggleMulti, validEmail,
  type BlockName, type CheckFailure, type Preview, type PreviewView, type SetResult,
} from "./planner.ts";
import { isVisible, questionById, questionsFor, rowForField, type QuestionId } from "./questions.ts";
import {
  blockAnnouncement, buildRow, buildSafetyCard, createContactCard, dogs, el, isRedirected, mount, reducedMotion, renderBlock,
  rowAnswered, sendLabel, shownCards, slot, updateContactCard,
  type ChosenTrainer, type MatchData, type RenderCtx, type RowCtx,
} from "./registry.ts";
import {
  applyParsed, applyPatch, clearDraft, emptyState, loadDraft, readParse, saveDraft, submitSources,
  type IntakeState, type ParseResult, type SavedScreen,
} from "./state.ts";

type ScreenId = "a1" | "a2" | "p1" | "p2" | "p3" | "p4";
type HistoryState = { mx?: ScreenId; depth?: number } | null;

const PARSE_TIMEOUT_MS = 5000; // a backstop to the server's own 4 s
const PREVIEW_TIMEOUT_MS = 3000;
const PREVIEW_DEBOUNCE_MS = 400;
const FOLD_DELAY_MS = 250;
const POINTER_WINDOW_MS = 1500;

const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const root = byId("mx");
const data = JSON.parse(byId("match-data").textContent || "{}") as MatchData;
const params = new URLSearchParams(location.search);

// sessionStorage can throw (blocked storage, private modes); the page works without it.
const store: Storage | null = (() => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
})();
const ssGet = (k: string): string | null => {
  try {
    return store?.getItem(k) ?? null;
  } catch {
    return null;
  }
};
const ssSet = (k: string, v: string) => {
  try {
    store?.setItem(k, v);
  } catch {
    /* not kept */
  }
};
const ssDel = (k: string) => {
  try {
    store?.removeItem(k);
  } catch {
    /* nothing to remove */
  }
};

// ---- Elements.
const form = byId<HTMLFormElement>("mx-form");
const titleEl = byId("mx-title");
const ledeEl = byId("mx-lede");
const noteEl = byId("mx-note");
const railEl = byId("mx-rail");
const stepEl = byId("mx-step");
const timeEl = byId("mx-time");
const fillEl = byId("mx-fill");
const barEl = byId("mx-bar");
const backBtn = byId<HTMLButtonElement>("mx-back");
const nextBtn = byId<HTMLButtonElement>("mx-next");
const supplyEl = byId("mx-supply");
const liveEl = byId("mx-live");
const logEl = byId("mx-log");
const sheet = byId<HTMLDialogElement>("mx-sheet");
const sheetBody = byId("mx-sheet-body");
const askText = byId<HTMLTextAreaElement>("ask-text");
const askZip = byId<HTMLInputElement>("ask-zip");
const askError = byId("ask-error");

// ---- State.
let state: IntakeState = emptyState();
let screen: ScreenId | null = null;
let depth = 0; // how many of our own history entries sit behind the current one
let done = false;
let sending = false;
let fellBack = false; // the AI path handed over to the quick questions
let revealNext = false; // the next brief render is the screen's first: reveal every block
let lastPointer = 0;
let foldTimer: number | undefined;
const folded = new Set<QuestionId>();
const notes = new Map<QuestionId, string>();
const errors = new Map<QuestionId, string>();
const liked = new Set<string>();

let preview: PreviewView = { status: "idle", data: null };
let previewKey = "";
let previewSeq = 0;
let previewTimer: number | undefined;
let previewCtrl: AbortController | null = null;
let refreshing = false; // a re-run is in flight while the last results stay on screen

let parse: ParseResult | null = null;
let parsedText = "";
let parseSeq = 0;
let parsing = false;
// The owner's own words: memory only, never sessionStorage or the URL.
let ownerWords = "";
let a2Queue: (QuestionId | "safety")[] = [];
let a2Index = 0;
let a2SafetyDone = false;
let a2Ready = false;

// ---- The trainer the owner came from, if any.
const chosenSlug = params.get("trainer");
const chosen: ChosenTrainer | null = chosenSlug && Object.hasOwn(data.chosenInfo, chosenSlug) ? data.chosenInfo[chosenSlug] : null;

function renderChosen() {
  if (!chosen) return;
  const pic = byId("chosen-pic");
  if (chosen.photo) {
    const img = document.createElement("img");
    img.src = chosen.photo;
    img.alt = "";
    pic.appendChild(img);
  } else {
    pic.textContent = chosen.initials;
    pic.style.background = chosen.colour;
  }
  byId("chosen-name").textContent = chosen.name;
  byId("chosen-area").textContent = chosen.area;
  byId("chosen").hidden = false;
}

// ---- Saved answers, links and the chosen trainer's format.
const saved = loadDraft(store);
if (saved) state = saved.state;

// Links like /match?problem=leash_reactivity (the homepage finder, problem pages, guides).
const preProblem = params.get("problem");
if (preProblem && (OPTIONS.problems as readonly string[]).includes(preProblem)) {
  if (!state.answers.problems.includes(preProblem)) toggleMulti(state, "problems", preProblem, true, "owner");
  if (state.answers.problems.includes(preProblem)) folded.add("problems");
}
// ...and the homepage finder's ZIP code, kept for screen 3.
const preZip = params.get("zip");
if (preZip && /^\d{5}$/.test(preZip)) setText(state, "zip", preZip, "owner");
// A trainer with a single format: preselect it, the owner can still change it.
if (chosen && chosen.formats.length === 1 && !state.answers.format && (OPTIONS.format as readonly string[]).includes(chosen.formats[0])) {
  setSingle(state, "format", chosen.formats[0], "trainer_default");
}
// A restored draft shows its answers folded, so the owner sees what's left.
if (saved) {
  for (const s of [1, 3] as const) for (const q of questionsFor(s)) if (q.fold && rowAnswered(q.id, state)) folded.add(q.id);
}

// ---- Which path (AI search test: 50/50 for 2 weeks; ship only if completion improves).
// The "Ask about your dog" box hands its text over in sessionStorage (?from=ask); ?ask= remains for
// visitors without JavaScript. Either way the text leaves the URL at once.
let asked = "";
if (params.get("from") === "ask") {
  asked = ssGet("intake_ask") ?? "";
  ssDel("intake_ask");
}
if (!asked) asked = params.get("ask") ?? "";
asked = asked.trim().slice(0, 600);
if (params.has("ask") || params.has("from")) {
  const u = new URL(location.href);
  u.searchParams.delete("ask");
  u.searchParams.delete("from");
  history.replaceState(history.state, "", u.pathname + u.search + u.hash);
}

let variant: "ai" | "plain" = "plain";
if (data.aiSearch) {
  const stored = ssGet("intake_variant");
  variant = stored === "ai" || stored === "plain" ? stored : Math.random() < 0.5 ? "ai" : "plain";
  if (asked) variant = "ai";
  ssSet("intake_variant", variant);
  // Owners who already picked a problem or a trainer, or who are part-way through, go straight to the questions.
  if ((preProblem || chosen || saved) && !asked) variant = "plain";
  // QA only, and only while the test runs.
  const qa = params.get("variant");
  if (qa === "ai" || qa === "plain") variant = qa;
} else {
  ssSet("intake_variant", "plain");
}

let started = Boolean(saved);
function markStarted() {
  if (started) return;
  started = true;
  try {
    navigator.sendBeacon?.("/api/intake-start", new Blob([JSON.stringify({ variant })], { type: "application/json" }));
  } catch {
    /* the count is best effort */
  }
}

// ---- The contact card: built once, so re-rendering the brief never loses what the owner typed.
const contactCard = createContactCard();
const contactInput = (name: string) => contactCard.querySelector<HTMLInputElement>(`[name="${name}"]`);
const emailEl = contactInput("email")!;
const consentEl = contactInput("consent")!;
const notesEl = contactCard.querySelector<HTMLTextAreaElement>("textarea[name=notes]")!;
const contactError = slot(contactCard, "error")!;
const sendBtn = slot(contactCard, "send") as HTMLButtonElement;
// With the AI search off, words from an old "Ask" link become a draft note for the owner to review;
// nothing goes to the model.
if (asked && !data.aiSearch) {
  notesEl.value = asked.slice(0, 500);
  (slot(contactCard, "notebox") as HTMLDetailsElement).open = true;
}

// ---- Helpers.

const PLAIN: readonly ScreenId[] = ["p1", "p2", "p3", "p4"];
const isPlain = (s: ScreenId | null): s is "p1" | "p2" | "p3" | "p4" => !!s && PLAIN.includes(s);
const screenNum = (s: ScreenId): SavedScreen => (s === "p1" ? 1 : s === "p2" ? 2 : s === "p3" ? 3 : 4);
const briefShowing = () => screen === "p4" || (screen === "a2" && a2Ready);
const aiRisk = (): RiskFlag | null => parse?.risk_flag ?? null;

function hasAnyAnswer(): boolean {
  return Object.values(state.answers).some((v) => (Array.isArray(v) ? v.length > 0 : v !== "" && v !== null));
}

function save() {
  // Nothing is saved from the describe box: a draft sends the next visit to the quick questions.
  if (!screen || screen === "a1" || !hasAnyAnswer()) return;
  saveDraft(store, state, isPlain(screen) ? screenNum(screen) : 4);
}

function announce(msg: string) {
  liveEl.textContent = "";
  requestAnimationFrame(() => (liveEl.textContent = msg));
}

function rowCtx(scope: string): RowCtx {
  return {
    state,
    counts: data.counts,
    methodText: data.methodText,
    folded: scope === "sheet" ? new Set() : folded,
    notes,
    errors,
    biteHint: scope === "a2" && BITE_HINT_FLAGS.has(aiRisk() ?? "none"),
    next: scope === "a2",
  };
}

function renderCtx(): RenderCtx {
  return { state, preview, parse, data, chosen, liked, ai: screen === "a2" && parse !== null };
}

// Focus survives re-renders: remember what had it, and put it back on the new copy.
function focusKey(node: Element | null): string | null {
  if (!(node instanceof HTMLElement)) return null;
  if (node.dataset.key) return `key|${node.dataset.key}`;
  if (node instanceof HTMLInputElement && node.name) return `input|${node.name}|${node.type === "radio" || node.type === "checkbox" ? node.value : ""}`;
  if (node.dataset.action) return `action|${node.dataset.action}|${node.dataset.row ?? ""}`;
  return null;
}

function restoreFocus(key: string | null) {
  if (!key) return;
  const [kind, a, b] = key.split("|");
  let selector = "";
  if (kind === "key") selector = `[data-key="${CSS.escape(a)}"]`;
  else if (kind === "input") selector = `input[name="${CSS.escape(a)}"]${b ? `[value="${CSS.escape(b)}"]` : ""}`;
  else if (kind === "action") selector = `[data-action="${CSS.escape(a)}"]${b ? `[data-row="${CSS.escape(b)}"]` : ""}`;
  if (!selector) return;
  // The same chip can exist on a hidden screen; only a visible copy takes focus.
  const target = [...root.querySelectorAll<HTMLElement>(selector)].find((x) => x.getClientRects().length > 0);
  target?.focus({ preventScroll: true });
}

function keepFocus(render: () => void) {
  const active = document.activeElement;
  const key = focusKey(active);
  const caret = active instanceof HTMLInputElement && active.type === "text" ? active.selectionStart : null;
  render();
  if (active && document.contains(active)) return;
  restoreFocus(key);
  const now = document.activeElement;
  if (caret !== null && now instanceof HTMLInputElement && now.type === "text") now.setSelectionRange(caret, caret);
}

function rowEl(scope: string, id: QuestionId): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-scope="${scope}"][data-row="${id}"]`);
}

function focusRow(node: HTMLElement | null) {
  if (!node) return;
  const target = node.querySelector<HTMLElement>("input:checked") ?? node.querySelector<HTMLElement>("input, textarea, button:not(.mx-change)");
  target?.focus({ preventScroll: true });
  node.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
}

function shake(node: Element | null) {
  if (!(node instanceof HTMLElement)) return;
  node.classList.remove("is-shake");
  void node.offsetWidth; // restart the animation
  node.classList.add("is-shake");
  node.addEventListener("animationend", () => node.classList.remove("is-shake"), { once: true });
}

// ---- Rows on the question screens.

function screenRows(n: 1 | 3): HTMLElement[] {
  const c = rowCtx(`p${n}`);
  const out: HTMLElement[] = [];
  let extras: HTMLElement | null = null;
  for (const q of questionsFor(n)) {
    if (!isVisible(q, state.answers)) continue;
    const node = buildRow(q.id, `p${n}`, c);
    if (q.kind === "text") {
      // Breed and the dog's name sit together as one quiet optional row.
      extras ??= el("div", "mx-extras");
      extras.append(node);
      if (!out.includes(extras)) out.push(extras);
    } else out.push(node);
  }
  return out;
}

function renderRows(n: 1 | 3) {
  keepFocus(() => byId(`rows-${n}`).replaceChildren(...screenRows(n)));
}

function renderSafety(scope: "p2" | "a2", target: HTMLElement, confirm: boolean) {
  keepFocus(() => target.replaceChildren(buildSafetyCard(scope, rowCtx(scope), { confirm, aiRisk: aiRisk() })));
}

function refreshRow(scope: string, id: QuestionId) {
  const old = rowEl(scope, id);
  if (!old) return;
  keepFocus(() => old.replaceWith(buildRow(id, scope, rowCtx(scope))));
}

/** Rows whose options or text depend on another answer on the same screen. */
const DEPENDENTS: Partial<Record<string, QuestionId[]>> = {
  format: ["budget", "zip"],
  problems: ["age"],
  dog_name: ["age", "weight"],
};
/** Rows that redraw themselves after a change (a note, an offer or an explainer follows the answer). */
const SELF_REFRESH = new Set<QuestionId>(["problems", "onset", "age", "method"]);

// ---- Screens.

function prevScreen(s: ScreenId | null): ScreenId | null {
  switch (s) {
    case "p1": return variant === "ai" ? "a1" : null;
    case "p2": return "p1";
    case "p3": return "p2";
    case "p4": return "p3";
    case "a2": return "a1";
    default: return null;
  }
}

/** how: "push" adds a history entry (moving forward), "replace" rewrites the current one, "none" leaves history alone. */
function show(next: ScreenId, how: "push" | "replace" | "none" = "push", focus = true) {
  if (sheet.open) closeSheet();
  clearTimeout(foldTimer);
  screen = next;
  root.dataset.screen = next;
  for (const s of form.querySelectorAll<HTMLElement>(".mx-screen")) s.hidden = s.dataset.screen !== next;
  if (how === "push") {
    depth++;
    history.pushState({ mx: next, depth }, "");
  } else if (how === "replace") history.replaceState({ mx: next, depth }, "");
  errors.clear();
  if (next !== "p1") fellBack = false;
  revealNext = true;
  renderScreen();
  updateChrome();
  save();
  if (focus) titleEl.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}

function renderScreen() {
  switch (screen) {
    case "p1": renderRows(1); break;
    case "p2": renderSafety("p2", byId("rows-2"), false); break;
    case "p3": renderRows(3); break;
    case "p4":
      if (!schedulePreview(0)) renderBrief();
      break;
    case "a2": renderA2(); break;
    default: break;
  }
}

const RAIL_PLAIN = ["Dog", "Safety", "Training", "Send"];
const RAIL_AI = ["Describe", "Brief"];
const TIME_LEFT: Record<string, string> = { p1: "About 90 seconds", p2: "About a minute left", p3: "Under a minute left", p4: "Last step" };

function renderRail() {
  const ai = screen === "a1" || screen === "a2";
  const labels = ai ? RAIL_AI : RAIL_PLAIN;
  const current = ai ? (screen === "a1" ? 0 : 1) : screenNum(screen ?? "p1") - 1;
  if (railEl.childElementCount !== labels.length || railEl.dataset.kind !== (ai ? "ai" : "plain")) {
    railEl.dataset.kind = ai ? "ai" : "plain";
    railEl.replaceChildren(...labels.map((l) => el("li", "", l)));
  }
  [...railEl.children].forEach((li, i) => {
    li.classList.toggle("is-done", i < current);
    li.classList.toggle("is-current", i === current);
    if (i === current) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });
  if (ai) {
    const answered = REQUIRED_FIELDS.length - missingFields(state).length;
    stepEl.textContent = screen === "a1" ? "Step 1 of 2" : `${answered} of ${REQUIRED_FIELDS.length} answered`;
    timeEl.textContent = "";
    fillEl.hidden = screen !== "a2";
    (fillEl.firstElementChild as HTMLElement).style.width = `${Math.round((100 * answered) / REQUIRED_FIELDS.length)}%`;
  } else {
    stepEl.textContent = `Step ${current + 1} of 4`;
    timeEl.textContent = TIME_LEFT[screen ?? "p1"] ?? "";
    fillEl.hidden = true;
  }
}

function tapsLeft(): string {
  const n = missingFields(state).length;
  return n ? `${n} quick ${n === 1 ? "tap" : "taps"} left` : "All answered";
}

/** Title, intro, progress and the sticky bar for the current screen. */
function updateChrome() {
  const dog = state.answers.dog_name;
  const name = chosen?.name;
  let title = "";
  let lede = "";
  switch (screen) {
    case "a1":
      title = "Tell us about your dog";
      lede = "Describe the problem in your own words. We'll turn it into a brief for you to check, then show who's likely to fit.";
      break;
    case "a2":
      title = `${dogs(dog)} brief`;
      lede = parsing ? "Reading about your dog…" : a2Ready
        ? "Here's who's likely to fit. Nothing is sent until you say so."
        : "Check what we understood, then a few quick taps.";
      break;
    case "p1":
      title = name ? `Tell ${name} about your dog` : "Your dog and the problem";
      lede = name
        ? `About 90 seconds. We'll confirm ${name}'s openings and fit, and if they can't take your dog, suggest up to 2 similar trainers. Your contact details come last.`
        : "About 90 seconds. Your contact details come last, and we share your answers only with the trainers we match you with.";
      break;
    case "p2":
      title = "A quick safety check";
      lede = "Two questions, so we match you with someone qualified.";
      break;
    case "p3":
      title = "Training that fits";
      lede = "How, where and when. These decide which trainers can help.";
      break;
    case "p4":
      title = `${dogs(dog)} brief`;
      lede = "Check your answers, see who's likely to fit, then tell us where to send your matches.";
      break;
  }
  if (titleEl.textContent !== title) titleEl.textContent = title;
  ledeEl.textContent = lede;
  noteEl.hidden = !(fellBack && screen === "p1");
  if (!noteEl.hidden) noteEl.textContent = "Let's do it the quick way. Your description is kept, and goes to the trainers with your answers.";
  renderRail();

  // The sticky bar.
  barEl.hidden = screen === "a1" || done;
  backBtn.hidden = !prevScreen(screen);
  const asking = screen === "a2" && !a2Ready;
  nextBtn.hidden = asking;
  let status = "";
  let label = "Continue";
  let waiting = false;
  const ctx = { chosen, preview };
  if (asking) status = parsing ? "" : tapsLeft();
  else if (briefShowing()) {
    const p = preview.status === "ok" ? preview.data : null;
    if (preview.status === "loading" || refreshing) status = "Checking who fits…";
    else if (p) status = p.eligible_count !== null ? `${p.eligible_count} likely ${p.eligible_count === 1 ? "fits" : "fit"} your answers` : "";
    else status = supplyLine(supplyCount(data.counts, state.answers), data.metroName);
    label = validEmail(emailEl.value) ? sendLabel(ctx) : "Get these matches";
  } else if (isPlain(screen)) {
    status = supplyLine(supplyCount(data.counts, state.answers), data.metroName);
    const n = screenNum(screen) as 1 | 2 | 3;
    waiting = Boolean(check(n, state));
    label = n === 2 ? "Confirm and continue" : n === 3 ? "Show my likely matches" : "Continue";
  }
  if (sending) label = "Sending…";
  supplyEl.textContent = status;
  nextBtn.textContent = label;
  nextBtn.disabled = sending;
  // Still clickable while waiting, so a tap explains what's missing instead of doing nothing.
  nextBtn.classList.toggle("is-waiting", waiting);
  nextBtn.setAttribute("aria-disabled", String(waiting));
  if (screen === "p4" || screen === "a2") updateContactCard(contactCard, renderCtx());
}

function showFailure(f: CheckFailure, scope: string) {
  const id = rowForField(f.field as never);
  errors.set(id, f.message);
  folded.delete(id);
  if (scope === "p2") renderSafety("p2", byId("rows-2"), false);
  else refreshRow(scope, id);
  focusRow(rowEl(scope, id));
  announce(f.message);
}

function goBack() {
  const prev = prevScreen(screen);
  if (!prev) return;
  if (depth > 0 && (history.state as HistoryState)?.mx === screen) history.back();
  else show(prev, "replace");
}

function primary() {
  if (sending) return;
  if (briefShowing()) {
    if (validEmail(emailEl.value)) void submit();
    else scrollToContact();
    return;
  }
  if (!isPlain(screen) || screen === "p4") return;
  const n = screenNum(screen) as 1 | 2 | 3;
  const fail = check(n, state);
  if (fail) return showFailure(fail, screen);
  show(n === 1 ? "p2" : n === 2 ? "p3" : "p4");
}

function scrollToContact() {
  contactCard.scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
  emailEl.focus({ preventScroll: true });
}

// ---- Folding: a pointer tap on a one-answer row folds it and opens the next. Keyboard and arrow-key
// changes never fold, so nobody moving through options with the keyboard is carried past a question.

function maybeFold(scope: string, id: QuestionId, value: string) {
  const q = questionById(id);
  if (scope === "sheet" || !q.fold || !rowAnswered(id, state)) return;
  if (q.kind !== "single" && q.kind !== "zip") return;
  if (id === "method" && value === "not_sure") return; // leave time to read "What's the difference?"
  clearTimeout(foldTimer);
  const at = screen;
  foldTimer = window.setTimeout(() => {
    if (screen !== at || done || sheet.open) return;
    if (scope === "a2") advanceA2();
    else foldAndNext(scope, id);
  }, FOLD_DELAY_MS);
}

function foldAndNext(scope: string, id: QuestionId) {
  if (!rowAnswered(id, state)) return;
  folded.add(id);
  refreshRow(scope, id);
  const n = scope === "p1" ? 1 : 3;
  const rows = questionsFor(n).filter((q) => q.kind !== "text" && isVisible(q, state.answers));
  const total = rows.length + (questionsFor(n).some((q) => q.kind === "text") ? 1 : 0);
  const i = rows.findIndex((q) => q.id === id);
  const next = [...rows.slice(i + 1), ...rows.slice(0, i)].find((q) => !rowAnswered(q.id, state));
  if (!next) {
    nextBtn.focus({ preventScroll: true });
    announce("All answered. Continue when you're ready.");
    return;
  }
  if (folded.delete(next.id)) refreshRow(scope, next.id);
  focusRow(rowEl(scope, next.id));
  announce(`Question ${rows.indexOf(next) + 1} of ${total}`);
}

// ---- Answer changes.

function afterChange(scope: string, id: QuestionId, field: string, prevBite: string) {
  save();
  if (scope === "sheet") renderSheet();
  else if (scope === "p2" || (scope === "a2" && (id === "bite" || id === "bite_detail" || id === "household") && a2Queue[a2Index] === "safety")) {
    renderSafety(scope as "p2" | "a2", scope === "p2" ? byId("rows-2") : (byId("a2-ask").querySelector<HTMLElement>(".mx-card-slot") ?? byId("a2-ask")), scope === "a2");
    // The optional bite detail slides in only when it first appears.
    if (field === "bite" && BITE_DETAIL_FOR.includes(state.answers.bite) && !BITE_DETAIL_FOR.includes(prevBite)) {
      rowEl(scope, "bite_detail")?.classList.add("mx-slide");
    }
  } else {
    if (SELF_REFRESH.has(id)) refreshRow(scope, id);
    for (const d of DEPENDENTS[field] ?? []) refreshRow(scope, d);
  }
  if (scope === "a2") {
    renderA2Aside();
    const counter = byId("a2-ask").querySelector(".mx-counter");
    if (counter) counter.textContent = tapsLeft();
  }
  if (briefShowing()) {
    renderBrief();
    schedulePreview(PREVIEW_DEBOUNCE_MS);
  }
  updateChrome();
}

function onChange(e: Event) {
  const t = e.target;
  if (!(t instanceof HTMLInputElement)) return;
  const field = t.dataset.field;
  if (!field) {
    if (t === consentEl) contactError.hidden = true;
    return;
  }
  if (t.type === "text") return; // handled on input
  const row = t.closest<HTMLElement>("[data-row]");
  const scope = row?.dataset.scope ?? "";
  const id = (row?.dataset.row ?? rowForField(field as never)) as QuestionId;
  markStarted();
  errors.delete(id);
  const prevBite = state.answers.bite;
  let result: SetResult = { ok: true };
  if (t.type === "checkbox") {
    result = toggleMulti(state, field as "problems" | "household", t.value, t.checked, "owner");
    if (result.note === "cap") {
      t.checked = false;
      shake(t.closest("label"));
      notes.set("problems", "Up to 3");
      const note = row ? slot(row, "note") : null;
      if (note) {
        note.textContent = "Up to 3";
        note.hidden = false;
      }
      announce("You can choose up to 3.");
      return;
    }
    if (field === "problems") notes.delete("problems");
    if (field === "household") {
      // Keep the boxes in step with "None of these" without redrawing the row under the owner's finger.
      for (const box of row?.querySelectorAll<HTMLInputElement>("input[data-field=household]") ?? []) box.checked = state.answers.household.includes(box.value);
    }
  } else if (field === "bite_who" || field === "bite_when") {
    state.answers[field] = t.value;
  } else {
    result = setSingle(state, field as "onset", field === "travel_miles" ? Number(t.value) : t.value, "owner");
    if (field === "budget") notes.delete("budget");
  }
  if (result.note === "budget_reset") {
    notes.set("budget", "Budget reset because the format changed");
    announce("Budget reset because the format changed.");
  }
  afterChange(scope, id, field, prevBite);
  if (t.type === "radio" && Date.now() - lastPointer < POINTER_WINDOW_MS) maybeFold(scope, id, t.value);
}

function onInput(e: Event) {
  const t = e.target;
  if (t === askText) {
    autosize();
    askError.hidden = true;
    return;
  }
  if (t === askZip) {
    askZip.value = askZip.value.replace(/\D/g, "").slice(0, 5);
    askError.hidden = true;
    return;
  }
  if (t === emailEl) {
    contactError.hidden = true;
    updateChrome();
    return;
  }
  if (!(t instanceof HTMLInputElement)) return;
  const field = t.dataset.field;
  if (field !== "zip" && field !== "breed" && field !== "dog_name") return;
  const row = t.closest<HTMLElement>("[data-row]");
  const scope = row?.dataset.scope ?? "";
  markStarted();
  setText(state, field, t.value, "owner");
  if (field === "zip" && t.value !== state.answers.zip) t.value = state.answers.zip;
  errors.delete(rowForField(field));
  save();
  if (field === "dog_name" && scope !== "sheet") for (const d of DEPENDENTS.dog_name ?? []) refreshRow(scope, d);
  if (scope === "a2") renderA2Aside();
  if (briefShowing()) {
    renderBrief();
    schedulePreview(PREVIEW_DEBOUNCE_MS);
  }
  updateChrome();
}

function onClick(e: MouseEvent) {
  const target = (e.target as Element).closest<HTMLElement>("[data-action]");
  if (!target || !root.contains(target)) return;
  const action = target.dataset.action;
  const row = target.dataset.row as QuestionId | undefined;
  const scope = target.closest<HTMLElement>("[data-scope]")?.dataset.scope ?? "";
  switch (action) {
    case "unfold":
      if (!row) return;
      folded.delete(row);
      refreshRow(scope, row);
      focusRow(rowEl(scope, row));
      return;
    case "fold":
      if (row) foldAndNext(scope, row);
      return;
    case "next": {
      if (!row) return;
      if (!rowAnswered(row, state)) {
        const f = questionById(row).fields.find((x) => x !== "bite_who" && x !== "bite_when") ?? row;
        errors.set(row, messageFor(f as never));
        refreshRow(scope, row);
        focusRow(rowEl(scope, row));
        return;
      }
      advanceA2();
      return;
    }
    case "safety-confirm": {
      const fail = check(2, state);
      if (fail) {
        errors.set(rowForField(fail.field as never), fail.message);
        renderA2();
        focusRow(rowEl("a2", rowForField(fail.field as never)));
        announce(fail.message);
        return;
      }
      a2SafetyDone = true;
      advanceA2();
      return;
    }
    case "puppy":
      toggleMulti(state, "problems", "puppy_basics", true, "owner");
      save();
      refreshRow(scope, "problems");
      refreshRow(scope, "age");
      if (scope === "a2") renderA2Aside();
      announce("Added puppy basics.");
      updateChrome();
      return;
    case "sheet":
      if (row) openSheet(row);
      return;
    case "heart": {
      const ref = target.dataset.ref;
      if (!ref) return;
      const on = !liked.has(ref);
      if (on) liked.add(ref);
      else liked.delete(ref);
      target.setAttribute("aria-pressed", String(on));
      announce(on ? "Noted: you'd like to hear from this one." : "Removed.");
      return;
    }
    case "widen": {
      const w = preview.status === "ok" ? preview.data?.widen[Number(target.dataset.i)] : undefined;
      if (!w || !applyPatch(state, w.patch)) return;
      save();
      announce(`${w.label}. Updating your matches.`);
      renderBrief();
      schedulePreview(0);
      updateChrome();
      // A wider format can leave a gap (a budget band that no longer fits): ask for it.
      const gap = missingFields(state)[0];
      if (gap) openSheet(rowForField(gap));
      return;
    }
    case "send":
      void submit();
      return;
    case "starter": {
      const text = target.dataset.text ?? "";
      const cur = askText.value.trimEnd();
      askText.value = `${cur ? `${cur} ` : ""}${text} `.slice(0, 600);
      askText.focus();
      askText.setSelectionRange(askText.value.length, askText.value.length);
      autosize();
      return;
    }
    case "edit-words":
      goBack();
      return;
  }
}

// ---- The edit sheet: a chip in the brief opens its question; the change applies at once and
// the preview re-runs (debounced).

let sheetRow: QuestionId | null = null;
let sheetSnapshot = "";
let sheetOpener: string | null = null;

function sheetRows(): QuestionId[] {
  const a = state.answers;
  switch (sheetRow) {
    case null: return [];
    case "format": return ["format", "budget", ...(a.format !== "virtual" && a.travel_miles === null ? ["zip" as const] : [])];
    case "bite": return ["bite", ...(BITE_DETAIL_FOR.includes(a.bite) ? ["bite_detail" as const] : [])];
    default: return [sheetRow];
  }
}

function renderSheet() {
  const c = rowCtx("sheet");
  keepFocus(() => sheetBody.replaceChildren(...sheetRows().map((id) => buildRow(id, "sheet", c))));
}

function sheetValid(): boolean {
  return sheetRows().every((id) => !questionById(id).required || rowAnswered(id, state));
}

function openSheet(row: QuestionId) {
  sheetRow = row;
  sheetSnapshot = JSON.stringify(state);
  sheetOpener = focusKey(document.activeElement);
  errors.clear();
  renderSheet();
  if (typeof sheet.showModal === "function") sheet.showModal();
  else sheet.setAttribute("open", "");
  focusRow(sheetBody.querySelector<HTMLElement>("[data-row]"));
}

/** Closes the sheet. An answer left empty is put back as it was, so the brief never shows a gap. */
function closeSheet() {
  if (!sheetRow) return;
  if (!sheetValid()) state = JSON.parse(sheetSnapshot) as IntakeState;
  sheetRow = null;
  errors.clear();
  if (sheet.open) sheet.close();
  save();
  if (screen === "a2" && !a2Ready) renderA2();
  else if (briefShowing()) {
    renderBrief();
    schedulePreview(PREVIEW_DEBOUNCE_MS);
  }
  updateChrome();
  restoreFocus(sheetOpener);
}

byId("mx-sheet-done").addEventListener("click", () => {
  const missing = sheetRows().find((id) => questionById(id).required && !rowAnswered(id, state));
  if (missing) {
    const f = questionById(missing).fields[0];
    errors.set(missing, messageFor(f as never));
    renderSheet();
    focusRow(sheetBody.querySelector<HTMLElement>(`[data-row="${missing}"]`));
    return;
  }
  closeSheet();
});
byId("mx-sheet-x").addEventListener("click", closeSheet);
sheet.addEventListener("cancel", (e) => {
  e.preventDefault();
  closeSheet();
});
// A tap on the backdrop closes the sheet too.
sheet.addEventListener("click", (e) => {
  if (e.target === sheet) closeSheet();
});

// ---- The brief (P4, and A2 once every answer is in).

function readingSkeleton(): HTMLElement {
  const box = el("section", "blk blk-reading");
  box.setAttribute("aria-busy", "true");
  box.append(el("p", "blk-k", "Reading about your dog…"), el("span", "sk sk-line"), el("span", "sk sk-line short"));
  const chips = el("div", "sk-chiprow");
  for (let i = 0; i < 5; i++) chips.append(el("span", "sk sk-chip"));
  box.append(chips);
  return box;
}

function announceBlocks(names: BlockName[], ctx: RenderCtx) {
  logEl.replaceChildren();
  const still = reducedMotion();
  names.forEach((n, i) => {
    const text = blockAnnouncement(n, ctx);
    if (!text) return;
    const add = () => logEl.append(el("p", "", text));
    if (still) add();
    else window.setTimeout(add, i * 120);
  });
}

function renderBrief(animateResults = false) {
  if (!briefShowing()) return;
  const ctx = renderCtx();
  const blocks = planBlocks(state, preview, parse, data.explainers);
  const a2 = screen === "a2";
  const asideEl = byId(a2 ? "a2-aside" : "p4-aside");
  const mainEl = byId(a2 ? "a2-main" : "p4-main");
  const resultsEl = byId(a2 ? "a2-results" : "p4-results");
  const node = (n: BlockName) => renderBlock(n, ctx);
  const asideNames = blocks.filter((b) => ASIDE_BLOCKS.has(b));
  const mainNames = blocks.filter((b) => !ASIDE_BLOCKS.has(b) && b !== "ContactCard");
  const first = revealNext;
  revealNext = false;
  keepFocus(() => {
    mount(asideEl, asideNames.map(node).filter((x): x is HTMLElement => !!x), first && !a2);
    mount(resultsEl, mainNames.map(node).filter((x): x is HTMLElement => !!x), first || animateResults);
  });
  // The contact card stays the last block, and is only moved when it isn't already there.
  if (mainEl.lastElementChild !== contactCard) mainEl.append(contactCard);
  if (first) {
    contactCard.classList.add("mx-reveal");
    contactCard.style.animationDelay = reducedMotion() ? "" : `${(mainNames.length + 1) * 120}ms`;
  }
  resultsEl.classList.toggle("is-updating", refreshing);
  resultsEl.setAttribute("aria-busy", String(preview.status === "loading" || refreshing));
  updateContactCard(contactCard, ctx);
  if (first || animateResults) announceBlocks(first ? blocks : mainNames, ctx);
}

function previewBody(): string {
  const a = state.answers;
  return JSON.stringify({
    answers: {
      problems: a.problems, bite: a.bite, household: a.household, onset: a.onset, age: a.age, breed: a.breed.trim() || null,
      weight: a.weight, format: a.format, method: a.method, budget: a.budget, zip: a.zip, travel_miles: a.travel_miles, timing: a.timing,
    },
    requested_trainer: chosen ? chosenSlug : null,
    ai_risk: aiRisk(),
  });
}

/** Starts (delay 0) or schedules a preview when the answers are complete and changed. Returns whether it did. */
function schedulePreview(delay: number): boolean {
  clearTimeout(previewTimer);
  if (missingFields(state).length) return false;
  const body = previewBody();
  if (body === previewKey && preview.status !== "idle") return false;
  if (delay <= 0) void runPreview(body);
  else previewTimer = window.setTimeout(() => void runPreview(body), delay);
  return true;
}

async function runPreview(body: string) {
  previewKey = body;
  const seq = ++previewSeq;
  previewCtrl?.abort();
  const ctrl = new AbortController();
  previewCtrl = ctrl;
  // The first run shows skeleton cards; later runs keep the last results, dimmed, until the new ones land.
  if (preview.status === "ok") refreshing = true;
  else preview = { status: "loading", data: null };
  renderBrief();
  updateChrome();
  let next: Preview | null = null;
  const timer = window.setTimeout(() => ctrl.abort(), PREVIEW_TIMEOUT_MS);
  try {
    const res = await fetch("/api/match-preview", { method: "POST", headers: { "content-type": "application/json" }, body, signal: ctrl.signal });
    const json: unknown = await res.json().catch(() => null);
    next = res.ok ? readPreview(json) : null;
  } catch {
    next = null; // offline, aborted after 3 s, or no Functions (npm run dev): the supply line stays
  }
  clearTimeout(timer);
  if (seq !== previewSeq) return;
  refreshing = false;
  preview = next ? { status: "ok", data: next } : { status: "failed", data: null };
  const shown = new Set(next ? shownCards(next).map((c) => c.card.ref) : []);
  for (const ref of [...liked]) if (!shown.has(ref)) liked.delete(ref);
  renderBrief(true);
  updateChrome();
}

// ---- The AI path.

function autosize() {
  askText.style.height = "auto";
  const lh = parseFloat(getComputedStyle(askText).lineHeight) || 27;
  askText.style.height = `${Math.min(askText.scrollHeight + 2, Math.round(lh * 8 + 32))}px`;
}

function startA2() {
  const text = askText.value.trim();
  if (text.length < 8) {
    askError.textContent = "Tell us a little more, or answer the quick questions instead.";
    askError.hidden = false;
    askText.focus();
    return;
  }
  const zip = askZip.value.trim();
  if (zip && !/^\d{5}$/.test(zip)) {
    askError.textContent = "Enter a 5-digit ZIP code, or leave it empty.";
    askError.hidden = false;
    askZip.focus();
    return;
  }
  // The ZIP is merged here and never sent to the model.
  if (zip) setText(state, "zip", zip, "owner");
  markStarted();
  show("a2");
}

async function runParse() {
  const text = askText.value.trim();
  ownerWords = text;
  parse = null;
  parsedText = "";
  parsing = true;
  a2Ready = false;
  a2Queue = [];
  a2Index = 0;
  a2SafetyDone = false;
  const seq = ++parseSeq;
  renderA2();
  updateChrome();
  let result: ParseResult | null = null;
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), PARSE_TIMEOUT_MS);
  try {
    const res = await fetch("/api/parse-intake", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: ctrl.signal });
    result = res.ok ? readParse(await res.json().catch(() => null)) : null;
  } catch {
    result = null;
  }
  clearTimeout(timer);
  if (seq !== parseSeq) return;
  parsing = false;
  if (screen !== "a2") {
    // The owner went back while we read; keep a good reading for if they come forward again.
    if (result) {
      parse = result;
      parsedText = text;
    }
    return;
  }
  if (!result) {
    // { fallback: true }, an error or the 5 s backstop: the quick questions take over. Anything
    // already answered stays, and the owner's words are still sent with the request.
    fellBack = true;
    show("p1", "replace");
    announce("Let's do it the quick way.");
    return;
  }
  parse = result;
  parsedText = text;
  applyParsed(state, result.answers);
  save();
  buildA2Queue();
  revealNext = true;
  renderA2();
  updateChrome();
  announce("We've read your description. Please check what we understood.");
}

function buildA2Queue() {
  const risk = aiRisk() ?? "none";
  const rows: QuestionId[] = [];
  for (const f of gapOrder(missingFields(state), parse?.clarify ?? null, risk)) {
    const r = rowForField(f);
    if (!rows.includes(r)) rows.push(r);
  }
  // Bite and household are always asked, as fresh taps. They come first when the words raised a risk.
  a2Queue = SAFETY_FIRST_FLAGS.has(risk) ? ["safety", ...rows] : [...rows, "safety"];
  a2Index = 0;
  skipAnswered();
}

const cardDone = (item: QuestionId | "safety") => (item === "safety" ? a2SafetyDone : rowAnswered(item, state));

function skipAnswered() {
  while (a2Index < a2Queue.length && cardDone(a2Queue[a2Index])) a2Index++;
}

function advanceA2() {
  errors.clear();
  a2Index++;
  skipAnswered();
  if (a2Index >= a2Queue.length) {
    // An edit on the way can leave a new gap (a format change clears a budget band): ask for it too.
    const missing = missingFields(state);
    const more: (QuestionId | "safety")[] = [];
    for (const f of gapOrder(missing, null)) if (!more.includes(rowForField(f))) more.push(rowForField(f));
    if (missing.includes("bite") || missing.includes("household")) {
      a2SafetyDone = false;
      more.push("safety");
    }
    a2Queue.push(...more);
    skipAnswered();
  }
  if (a2Index >= a2Queue.length) {
    a2Ready = true;
    revealNext = true;
    renderA2();
    updateChrome();
    announce("All answered. Here's who's likely to fit.");
    return;
  }
  renderA2();
  updateChrome();
  focusRow(byId("a2-ask").querySelector<HTMLElement>("[data-row]"));
  announce(tapsLeft());
}

function renderA2Aside() {
  const aside = byId("a2-aside");
  if (parsing || !parse) {
    aside.replaceChildren(readingSkeleton());
    return;
  }
  if (a2Ready) return renderBrief();
  const ctx = renderCtx();
  keepFocus(() => {
    const nodes = (["AnswerHeader", "DogBrief"] as const).map((n) => renderBlock(n, ctx)).filter((x): x is HTMLElement => !!x);
    mount(aside, nodes, revealNext);
  });
}

function renderA2() {
  const words = ownerWords || askText.value.trim();
  byId("a2-quote-text").textContent = words;
  byId("a2-quote-peek").textContent = words.length > 48 ? `${words.slice(0, 48).trimEnd()}…` : words;
  const ask = byId("a2-ask");
  const results = byId("a2-results");
  if (!parsing && (!parse || parsedText !== askText.value.trim())) {
    void runParse();
    return;
  }
  if (parsing || !parse) {
    renderA2Aside();
    ask.replaceChildren();
    results.replaceChildren();
    contactCard.remove();
    return;
  }
  if (a2Ready) {
    ask.replaceChildren();
    // The results build in place below the brief; the preview starts at once.
    if (!schedulePreview(0)) renderBrief();
    return;
  }
  const first = revealNext;
  renderA2Aside();
  revealNext = false;
  results.replaceChildren();
  contactCard.remove();
  const item = a2Queue[a2Index];
  const counter = el("p", "mx-counter", tapsLeft());
  const slotEl = el("div", "mx-card-slot");
  if (first) slotEl.classList.add("mx-reveal");
  if (item === "safety") slotEl.append(buildSafetyCard("a2", rowCtx("a2"), { confirm: true, aiRisk: aiRisk() }));
  else if (item) {
    const wrap = el("div", "mx-clarify card");
    wrap.append(buildRow(item, "a2", rowCtx("a2")));
    slotEl.append(wrap);
  }
  keepFocus(() => ask.replaceChildren(counter, slotEl));
}

// ---- Submit.

async function submit() {
  if (sending) return;
  const contact = { email: emailEl.value.trim(), consent: consentEl.checked };
  const fail = check(4, state, contact);
  if (fail) {
    if (fail.field === "email" || fail.field === "consent") {
      contactError.textContent = fail.message;
      contactError.hidden = false;
      (fail.field === "email" ? emailEl : consentEl).focus();
      return;
    }
    // An answer went missing on the way (an edit): ask for it.
    openSheet(rowForField(fail.field));
    return;
  }
  sending = true;
  contactError.hidden = true;
  sendBtn.disabled = true;
  sendBtn.setAttribute("aria-busy", "true");
  sendBtn.textContent = "Sending…";
  updateChrome();
  const a = state.answers;
  const p = preview.status === "ok" ? preview.data : null;
  const shown = p ? shownCards(p).map((c) => c.card.ref) : [];
  const body: Record<string, unknown> = {
    problems: a.problems, bite: a.bite, household: a.household, onset: a.onset, age: a.age, breed: a.breed.trim(), weight: a.weight,
    format: a.format, method: a.method, budget: a.budget, zip: a.zip, travel_miles: a.travel_miles, timing: a.timing,
    name: contactInput("name")!.value.trim(),
    email: contact.email,
    phone: contactInput("phone")!.value.trim(),
    consent: true,
    website: contactInput("website")!.value, // honeypot
    requested_trainer: chosenSlug || null,
    utm: Object.fromEntries([...params].filter(([k]) => k.startsWith("utm_") || k === "fbclid" || k === "gclid")),
    referrer: document.referrer || null,
    variant,
    sources: submitSources(state),
  };
  if (a.dog_name.trim()) body.dog_name = a.dog_name.trim();
  if (BITE_DETAIL_FOR.includes(a.bite) && (a.bite_who || a.bite_when)) {
    body.bite_detail = { ...(a.bite_who ? { who: a.bite_who } : {}), ...(a.bite_when ? { when: a.bite_when } : {}) };
  }
  const note = notesEl.value.trim();
  if (note) body.notes = note;
  if (variant === "ai" && ownerWords) body.owner_words = ownerWords;
  if (parse) body.ai_risk = parse.risk_flag;
  if (shown.length) {
    body.preview_shown = shown;
    const hearts = shown.filter((r) => liked.has(r));
    if (hearts.length) body.liked = hearts;
  }
  if (p) {
    body.preview_level = p.level;
    if (p.eligible_count !== null) body.preview_eligible = Math.min(p.eligible_count, 500);
  }
  try {
    const res = await fetch("/api/intake", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { error?: string; notices?: unknown };
    if (!res.ok) throw new Error(json.error || "Something went wrong.");
    done = true;
    clearDraft(store);
    renderDone(json.notices, note);
  } catch (err) {
    contactError.textContent = `${(err as Error).message} Please try again, or email us if it keeps happening.`;
    contactError.hidden = false;
    sending = false;
    sendBtn.disabled = false;
    sendBtn.removeAttribute("aria-busy");
    updateChrome();
  }
}

function renderDone(rawNotices: unknown, note: string) {
  const redirected = isRedirected({ preview });
  form.hidden = true;
  barEl.hidden = true;
  byId("mx-progress").hidden = true;
  titleEl.hidden = true;
  ledeEl.hidden = true;
  noteEl.hidden = true;
  if (chosen && !redirected) {
    byId("done-text").textContent =
      `We'll check with ${chosen.name} and email you within 1 business day with their reply, their current prices and openings, and up to 2 similar trainers if they can't take your dog.`;
  }
  // The server's notices, as today: fixed safety text, shown before anything else.
  const notices = byId("done-notices");
  for (const n of Array.isArray(rawNotices) ? rawNotices : []) {
    if (!n || typeof n !== "object" || typeof (n as { text?: unknown }).text !== "string") continue;
    const { kind, text } = n as { kind?: string; text: string };
    notices.append(el("p", kind === "danger" ? "notice danger" : "notice", text));
  }
  const dl = byId("done-rows");
  for (const [k, v] of summaryRows(state.answers, { notes: note, ownerWords: variant === "ai" ? ownerWords : "", aiRisk: aiRisk() })) {
    if (!v) continue;
    dl.append(el("dt", "", k), el("dd", "", v));
  }
  // Named previews only: now the request is in, the owner can look at the trainers they saw.
  const p = preview.status === "ok" ? preview.data : null;
  if (p?.mode === "named") {
    const list = byId("done-cards-list");
    for (const { card } of shownCards(p)) {
      if (!card.name) continue;
      const req = p.requested;
      const slug = card.slug ?? (req && card.ref === req.card?.ref ? req.slug : null);
      const li = el("li");
      if (slug) {
        const link = el("a", "", card.name);
        link.href = `/trainers/${slug}`;
        li.append(link);
      } else li.textContent = card.name;
      list.append(li);
    }
    byId("done-cards").hidden = !list.childElementCount;
  }
  byId("done").hidden = false;
  window.scrollTo({ top: 0 });
  byId("done-title").focus({ preventScroll: true });
}

// ---- History: Back and Forward move between screens. After the request is sent, Back leaves the page.

addEventListener("popstate", (e) => {
  if (done) {
    history.back();
    return;
  }
  const st = e.state as HistoryState;
  if (!st?.mx) return;
  depth = st.depth ?? 0;
  let target: ScreenId = st.mx;
  if (isPlain(target)) target = `p${firstGap(state, screenNum(target))}` as ScreenId;
  if (target === "a2" && !askText.value.trim()) target = "a1";
  show(target, "none");
});

// ---- Wiring.

root.addEventListener("pointerdown", () => (lastPointer = Date.now()), true);
root.addEventListener("change", onChange);
root.addEventListener("input", onInput);
root.addEventListener("click", onClick);
form.addEventListener("submit", (e) => {
  // Enter in a field never jumps ahead; in the contact card it sends.
  e.preventDefault();
  if (contactCard.contains(document.activeElement)) void submit();
});
backBtn.addEventListener("click", goBack);
nextBtn.addEventListener("click", primary);
byId("ask-go").addEventListener("click", startA2);
byId("ask-skip").addEventListener("click", () => {
  markStarted();
  show("p1");
});
askText.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) startA2();
});
root.addEventListener("change", markStarted, { once: true });

// ---- Boot.

renderChosen();
if (variant === "ai") {
  show("a1", "replace", false);
  if (asked) {
    askText.value = asked;
    autosize();
    startA2();
  }
} else {
  // A reload keeps the browser's own entry for this screen; otherwise resume where the owner left off.
  const st = history.state as HistoryState;
  if (st?.mx) depth = st.depth ?? 0;
  const want: SavedScreen = st?.mx ? (isPlain(st.mx) ? screenNum(st.mx) : 4) : saved?.screen ?? 1;
  show(`p${Math.min(want, firstGap(state, want))}` as ScreenId, "replace", false);
}
