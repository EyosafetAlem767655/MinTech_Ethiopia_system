import {
  DOWNTIME_ROWS_STEP,
  PURCHASE_ITEM_STEP,
  PURCHASE_MATCH_STEP,
  applyPurchaseItemMatch,
  newGroupStep,
  assetPreview,
  isSkip,
  parseQty,
  pasteTemplate,
  stepsFor,
  type AssetFlowKind,
  type AssetFlowState,
  type AssetStep,
} from "@/lib/asset-flows";
import { FLOW_TITLE } from "@/lib/flow-titles";
import { SALES_PRODUCT_PREFIX, salesProductKey } from "@/lib/sales-invoice";
import { DELIVERY_PRODUCTS } from "@/lib/products";
import { parseFlowPaste } from "@/lib/flow-paste";
import { GRV_LINES_STEP, GRV_MATCH_OK, GRV_MATCH_STEP, SIV_COUNT_STEP, setGrvLines, type GrvLine } from "@/lib/grv-lines";
import { ADDED_GROUP, GROUP_BY_KEY, STORE_ITEM_BY_KEY, type StoreUnit } from "@/lib/store-items";
import { HOURS_KINDS, cellKey, isCellKey, normaliseCell, type HoursKind } from "@/lib/downtime-sheet";

/**
 * The web Data Submitter's form engine.
 *
 * The bot's step definitions (asset-flows.ts) stay the one description of every
 * report. Their `when`, `choicesFrom`, `validate` and prompt getters are server
 * code, so the page never sees a step: it sends what has been typed, and this
 * module answers with the fields to show now, in order, already resolved.
 *
 * Three web-only shapes replace what the bot does by copy-paste:
 *   • table  — a paste step's template, one input per "Name =" line. On the way
 *              back the cells are written out as exactly those lines and read by
 *              the flow's OWN parser (flow-paste.ts), so a figure is read by the
 *              same rules whichever door it came through.
 *   • lines  — a voucher's items (GRV / SIV), typed as rows and matched to the
 *              store list by the bot's own matcher.
 *   • hours  — the monthly downtime sheet as a grid, one row per line.
 */

export type WebFieldType =
  | "date" | "month" | "text" | "number" | "choice" | "multichoice"
  | "photo" | "photos" | "table" | "lines" | "hours";

export interface WebChoice { label: string; value: string }

export interface TableRow { id: string; label: string; value: string; numeric: boolean }
export interface TableSection { title: string; rows: TableRow[] }

export interface WebLine {
  name: string;
  desc: string;
  qty: number | null;
  cost: number | null;
  machine?: string;
  match?: string | null;
  matchLabel?: string;
  how?: string;
  unit?: string;
  group?: string;
}

export interface WebField {
  id: string;
  type: WebFieldType;
  label: string;
  prompt: string;
  value?: string | number;
  choices?: WebChoice[];
  columns?: number;
  maxTicks?: number;
  optional?: boolean;
  freeText?: boolean;
  table?: { sections: TableSection[] };
  lines?: { issue: boolean; withCost: boolean; expected?: number };
  hours?: { kinds: { key: HoursKind; label: string }[]; lines: number[] };
  error?: string;
}

/** What the page holds and sends back. Seeded facts are kept on the server. */
export interface WebFlowInput {
  kind: AssetFlowKind;
  answers: Record<string, string | number>;
  tables?: Record<string, Record<string, string>>;
  lines?: WebLine[];
  /** stepId → stored-file uuids (one for a photo step, several for photos). */
  photos?: Record<string, string[]>;
}

/** What only the server writes: the facts read when the flow opened, AI checks. */
export interface WebFlowServerState {
  seed: Record<string, string | number>;
  check?: AssetFlowState["check"];
  extraction?: AssetFlowState["extraction"];
}

const HOURS_LABEL_AM: Record<HoursKind, string> = {
  working: "Working · የሠራበት",
  power: "Power · መብራት",
  mech: "Mechanical · መካኒካል",
  elec: "Electrical · ኤሌክትሪካል",
  raw: "Raw material · ጥሬ ዕቃ",
  total: "Total · ድምር",
};

/** Telegram HTML → the few tags the page renders (b, i, u, code). Everything else is text. */
export function safePromptHtml(html: string): string {
  const escaped = String(html || "")
    .replace(/&(?!(amp|lt|gt|quot|#\d+);)/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return escaped
    .replace(/&lt;(\/?)(b|i|u|code|pre)&gt;/g, "<$1$2>")
    .replace(/&lt;br\s*\/?&gt;/g, "<br>");
}

/** A paste step that the web shows as a table. The sales block is not: its lines are all asked one by one. */
function isTableStep(kind: AssetFlowKind, step: AssetStep): boolean {
  if (step.type !== "paste") return false;
  if (kind === "sales_invoice") return false;
  if (step.id === GRV_LINES_STEP) return false;
  if (kind === "downtime" && step.id === DOWNTIME_ROWS_STEP) return false;
  return true;
}

/** The template a table step is built from, as sections of "Name =" rows. */
export function tableSpec(kind: AssetFlowKind, stepId: string, draft: Record<string, string | number>): TableSection[] {
  const template = pasteTemplate(kind, draft, stepId);
  const sections: TableSection[] = [];
  let current: TableSection | null = null;
  template.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const eq = line.indexOf("=");
    if (eq < 0) {
      current = { title: line.replace(/^-+\s*|\s*-+$/g, "").trim(), rows: [] };
      sections.push(current);
      return;
    }
    if (!current) {
      current = { title: "", rows: [] };
      sections.push(current);
    }
    const label = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    current.rows.push({ id: String(i), label, value, numeric: !/^(fgr|no\.?|name|ስም)$/i.test(label) });
  });
  return sections.filter((s) => s.rows.length > 0 || s.title);
}

/** The cells written back as the template's own lines, ready for the flow's parser. */
function tableText(kind: AssetFlowKind, stepId: string, draft: Record<string, string | number>, cells: Record<string, string>): string {
  const template = pasteTemplate(kind, draft, stepId);
  return template
    .split(/\r?\n/)
    .map((raw, i) => {
      const eq = raw.indexOf("=");
      if (eq < 0) return raw;
      const typed = cells[String(i)];
      const value = typed === undefined ? raw.slice(eq + 1).trim() : String(typed).trim();
      return `${raw.slice(0, eq).trim()}=${value}`;
    })
    .join("\n");
}

const filledCells = (cells: Record<string, string> | undefined) =>
  Object.values(cells || {}).some((v) => String(v ?? "").trim() !== "");

/** Item lines from the page, checked: a match must name a real store item. */
export function cleanLines(lines: WebLine[] | undefined): GrvLine[] {
  return (lines || [])
    .filter((l) => String(l.name || "").trim() && Number(l.qty) > 0)
    .slice(0, 40)
    .map((l) => {
      const item = l.match ? STORE_ITEM_BY_KEY.get(String(l.match)) : undefined;
      return {
        name: String(l.name).trim().slice(0, 120),
        desc: String(l.desc || "").trim().slice(0, 120),
        qty: Number(l.qty),
        cost: Number(l.cost) > 0 ? Number(l.cost) : null,
        ...(l.machine ? { machine: String(l.machine).trim().slice(0, 80) } : {}),
        match: item ? item.key : null,
        group: item ? item.group : GROUP_BY_KEY.has(String(l.group)) ? String(l.group) : ADDED_GROUP,
        unit: (item ? item.unit : (l.unit as StoreUnit)) || "pcs",
        how: item ? ((l.how as GrvLine["how"]) || "manual") : l.how === "pending" || !l.how ? "pending" : "manual",
      } as GrvLine;
    });
}

/**
 * The draft as the save will see it: the typed answers, the server's seeded
 * facts (never from the page), the tables read through their parsers, the
 * voucher lines, and the downtime cells. Also returns what the tables could
 * not read, per table step.
 */
export function effectiveDraft(
  input: WebFlowInput,
  server: WebFlowServerState
): { draft: Record<string, string | number>; tableProblems: Record<string, string[]> } {
  const seedKeys = new Set(Object.keys(server.seed || {}));
  const draft: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(input.answers || {})) {
    if (seedKeys.has(k) || k.startsWith("_")) continue;
    if (typeof v === "string" || typeof v === "number") draft[k] = v;
  }
  Object.assign(draft, server.seed || {});

  // The voucher lines, before the steps are worked out: the SIV's machine
  // questions and the match step depend on them.
  if (input.kind === "grv" || input.kind === "store_issue") {
    const lines = cleanLines(input.lines);
    if (lines.length > 0) {
      setGrvLines(draft, lines);
      if (input.kind === "store_issue") draft[SIV_COUNT_STEP] = lines.length;
      // A new item's group was picked beside it on the page.
      lines.forEach((l, i) => {
        if (!l.match && l.group && l.group !== ADDED_GROUP) draft[newGroupStep(i + 1)] = l.group;
      });
      // The page shows every match beside its line; reaching the review is the confirmation.
      draft[GRV_MATCH_STEP] = lines.every((l) => l.how !== "pending") ? GRV_MATCH_OK : "";
    }
  }

  // The item bought, matched to the store list as soon as it is typed — the
  // person's own pick from the suggestions survives the re-match.
  if (input.kind === "item_purchase" && draft[PURCHASE_ITEM_STEP]) {
    const picked = draft[PURCHASE_MATCH_STEP];
    applyPurchaseItemMatch(draft);
    if (picked !== undefined && picked !== "") draft[PURCHASE_MATCH_STEP] = picked;
  }

  // A brand left empty on the sales report was not sold: 0 (owner, 29 Nov 2026).
  // Only the brand quantities — every other empty field is still asked for.
  if (input.kind === "sales_invoice") {
    for (const code of DELIVERY_PRODUCTS) {
      const k = salesProductKey(code);
      if (draft[k] === undefined || draft[k] === "") draft[k] = 0;
    }
  }

  const tableProblems: Record<string, string[]> = {};
  // Twice: a table can answer a question that shows or hides another table
  // (production's "Grade 1?" opens a second block).
  for (let pass = 0; pass < 2; pass++) {
    for (const step of stepsFor(input.kind, draft)) {
      if (!isTableStep(input.kind, step)) continue;
      const cells = input.tables?.[step.id];
      if (!filledCells(cells)) continue;
      const parsed = parseFlowPaste(input.kind, step.id, tableText(input.kind, step.id, draft, cells || {}));
      Object.assign(draft, parsed.values);
      tableProblems[step.id] = [...parsed.invalid, ...parsed.unknown].slice(0, 12);
    }
  }
  return { draft, tableProblems };
}

/** One answer as the bot would have stored it, or why it cannot be. */
function normalise(step: AssetStep, raw: string | number | undefined, draft: Record<string, string | number>): { value?: string | number; error?: string } {
  if (raw === undefined || raw === null || String(raw).trim() === "") return {};
  const text = String(raw).trim();
  if (step.type === "number") {
    if (step.skippable && isSkip(text)) return { value: "" };
    const n = typeof raw === "number" ? raw : parseQty(text);
    if (n === null || !isFinite(Number(n))) return { error: "ቁጥር ይፃፉ · Enter a number" };
    return { value: Number(n) };
  }
  if (step.type === "choice") {
    const choices = choicesOf(step, draft);
    if (choices.some((c) => c.value === text)) return { value: text };
    if (step.freeText) return { value: text.slice(0, 120) };
    return { error: "ከዝርዝሩ ይምረጡ · Pick one of the choices" };
  }
  if (step.type === "multichoice") {
    const allowed = new Set(choicesOf(step, draft).map((c) => c.value));
    const picked = text.split(",").map((v) => v.trim()).filter((v) => allowed.has(v));
    const unique = [...new Set(picked)];
    if (step.maxTicks && unique.length > step.maxTicks) return { error: `እስከ ${step.maxTicks} ብቻ · At most ${step.maxTicks}` };
    return { value: unique.join(",") };
  }
  if (step.type === "date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return { error: "ቀን ይምረጡ · Pick a date" };
    return { value: text };
  }
  if (step.type === "month") {
    if (!/^\d{4}-\d{2}$/.test(text)) return { error: "ወር ይምረጡ · Pick a month" };
    return { value: text };
  }
  if (step.type === "text") {
    if (step.skippable && isSkip(text)) return { value: "" };
    if (step.validate) {
      const r = step.validate(text);
      return r.ok ? { value: r.value } : { error: r.error };
    }
    return { value: text.slice(0, 2000) };
  }
  return { value: text };
}

function choicesOf(step: AssetStep, draft: Record<string, string | number>): WebChoice[] {
  const list = step.choicesFrom ? step.choicesFrom(draft) : step.choices || [];
  return list.map((c) => ({ label: c.label, value: c.value }));
}

function stepLabel(step: AssetStep): string {
  if (step.label) return step.label;
  return step.id.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
}

export interface Described {
  title: string;
  fields: WebField[];
  /** The answers, cleaned the way the bot stores them (numbers as numbers…). */
  answers: Record<string, string | number>;
  /** Every field still needing an answer, by id. Empty = ready to review. */
  missing: string[];
  errors: Record<string, string>;
}

/**
 * The form as it stands: the visible fields in order, with their current
 * values, what is still missing, and what does not read.
 */
export function describeFlow(input: WebFlowInput, server: WebFlowServerState): Described {
  // Clean the answers first, against the steps they belong to. Repeated until
  // nothing new appears: "115,000" only reads as a number once cleaned, and
  // only then do the questions that depend on the amount (bank, cheque, WHT)
  // show — and their answers need cleaning too.
  let answers: Record<string, string | number> = {};
  let errors: Record<string, string> = {};
  for (let pass = 0; pass < 4; pass++) {
    const nextAnswers: Record<string, string | number> = {};
    const nextErrors: Record<string, string> = {};
    const probe = effectiveDraft({ ...input, answers: { ...input.answers, ...answers } }, server).draft;
    for (const step of stepsFor(input.kind, probe)) {
      if (step.type === "paste" || step.type === "photo" || step.type === "photos") continue;
      const r = normalise(step, input.answers?.[step.id], probe);
      if (r.error) nextErrors[step.id] = r.error;
      else if (r.value !== undefined) nextAnswers[step.id] = r.value;
    }
    const stable = JSON.stringify(nextAnswers) === JSON.stringify(answers) && JSON.stringify(nextErrors) === JSON.stringify(errors);
    answers = nextAnswers;
    errors = nextErrors;
    if (stable) break;
  }
  // Downtime cells are answers too, outside the steps.
  for (const [k, v] of Object.entries(input.answers || {})) {
    if (!isCellKey(k) || String(v ?? "").trim() === "") continue;
    const c = normaliseCell(String(v));
    if (c.ok) answers[k] = c.value;
    else errors[k] = c.error;
  }

  const clean: WebFlowInput = { ...input, answers };
  const { draft, tableProblems } = effectiveDraft(clean, server);
  const fields: WebField[] = [];
  const missing: string[] = [];

  for (const step of stepsFor(input.kind, draft)) {
    const prompt = safePromptHtml(step.promptFrom ? step.promptFrom(draft) : step.prompt);
    const base = { id: step.id, label: stepLabel(step), prompt, optional: !!step.skippable };

    if (isTableStep(input.kind, step)) {
      const sections = tableSpec(input.kind, step.id, draft);
      const cells = input.tables?.[step.id] || {};
      for (const s of sections) for (const r of s.rows) if (cells[r.id] !== undefined) r.value = String(cells[r.id]);
      const problems = tableProblems[step.id] || [];
      fields.push({ ...base, type: "table", table: { sections }, error: problems.length ? `አልተነበበም · Not read: ${problems.join(" · ")}` : undefined });
      // A store-count block may be left empty (not counted); every other table needs a figure.
      if (!step.skippable && !filledCells(cells)) missing.push(step.id);
      continue;
    }

    // The sales block is only a shortcut for questions shown one by one here.
    if (step.type === "paste" && input.kind === "sales_invoice") continue;

    if (step.id === GRV_LINES_STEP) {
      const issue = input.kind === "store_issue";
      fields.push({ ...base, type: "lines", label: "Items · ዕቃዎች", lines: { issue, withCost: !issue } });
      const lines = cleanLines(input.lines);
      const noQty = (input.lines || []).filter((l) => String(l.name || "").trim() && !(Number(l.qty) > 0)).length;
      if (noQty > 0) {
        missing.push(step.id);
        errors[step.id] = `🔢 ${noQty} ዕቃ ብዛት የለውም · ${noQty} item(s) need a quantity`;
      } else if (lines.length === 0) missing.push(step.id);
      else if (lines.some((l) => l.how === "pending")) {
        missing.push(step.id);
        errors[step.id] = "🔎 ዕቃዎቹን ከመጋዘን ዝርዝሩ ጋር ያገናኙ · Match the items to the store list";
      }
      continue;
    }
    // Shown beside each line on the page; nothing to ask separately.
    if (step.id === GRV_MATCH_STEP || step.id === SIV_COUNT_STEP) continue;
    if (step.id.startsWith("newGrp:")) {
      // Picked beside the new item in the list; still needed if it was not.
      if (!draft[step.id]) {
        missing.push(GRV_LINES_STEP);
        errors[GRV_LINES_STEP] = "🆕 ለአዲሱ ዕቃ ክፍል ይምረጡ · Pick a group for each new item";
      }
      continue;
    }

    if (input.kind === "downtime" && (step.id === DOWNTIME_ROWS_STEP || step.type === "photos")) {
      if (step.type === "photos") {
        fields.push({
          ...base,
          type: "photos",
          label: "Sheet photo · የሉሁ ፎቶ",
          prompt: "📷 የወሩን Production Hours Report ፎቶ ይጫኑ፣ ከዚያ «🤖 አንብብ» ይጫኑ — ወይም ሰንጠረዡን በእጅ ይሙሉ።<br><i>Upload the sheet photo and press Read, or fill the grid by hand.</i>",
          optional: true,
        });
        fields.push({
          id: "hours",
          type: "hours",
          label: "Production hours · የምርት ሰዓት",
          prompt: "ሰዓት (ሰ:ደ) / ቀን — ለምሳሌ <code>270:00 / 22.5</code>። ባዶ ከሆነ \"-\"።",
          hours: { kinds: HOURS_KINDS.map((k) => ({ key: k, label: HOURS_LABEL_AM[k] })), lines: hoursLines(draft) },
        });
        if (!Object.keys(draft).some(isCellKey)) missing.push("hours");
      }
      continue;
    }

    if (step.type === "photo" || step.type === "photos") {
      const have = input.photos?.[step.id] || [];
      fields.push({ ...base, type: step.type, optional: !step.required && step.type === "photos" ? true : base.optional });
      if (have.length === 0 && step.type === "photo") missing.push(step.id);
      if (have.length === 0 && step.type === "photos" && step.required) missing.push(step.id);
      continue;
    }

    const brand = input.kind === "sales_invoice" && step.id.startsWith(SALES_PRODUCT_PREFIX);
    const field: WebField = {
      ...base,
      ...(brand ? { optional: true } : {}),
      type: step.type as WebFieldType,
      value: answers[step.id] ?? (input.answers?.[step.id] as string | number | undefined),
      error: errors[step.id],
    };
    if (step.type === "choice" || step.type === "multichoice") {
      field.choices = choicesOf(step, draft);
      field.columns = step.columns;
      field.maxTicks = step.maxTicks;
      field.freeText = step.freeText;
    }
    fields.push(field);
    const v = draft[step.id];
    if (!step.skippable && !brand && (v === undefined || v === "")) missing.push(step.id);
  }

  for (const f of fields) if (!f.error && errors[f.id]) f.error = errors[f.id];
  return { title: FLOW_TITLE[input.kind], fields, answers, missing: [...new Set(missing)], errors };
}

function hoursLines(draft: Record<string, string | number>): number[] {
  const seen = new Set<number>([1, 2, 3]);
  for (const k of Object.keys(draft)) {
    const m = k.match(/^ph:(\d+):/);
    if (m) seen.add(Number(m[1]));
  }
  return [...seen].sort((a, b) => a - b);
}

/** The state the bot's preview and save take, built from the page's input. */
export function toAssetState(input: WebFlowInput, server: WebFlowServerState): AssetFlowState {
  const described = describeFlow(input, server);
  const { draft } = effectiveDraft({ ...input, answers: described.answers }, server);
  const photos = input.photos || {};
  const photoByStep: Record<string, string> = {};
  for (const [step, ids] of Object.entries(photos)) if (ids?.[0]) photoByStep[step] = ids[0];
  const allPhotos = Object.values(photos).flat().filter(Boolean);
  return {
    kind: input.kind,
    step: "review",
    draft,
    photoFileId: input.kind === "tool_request" ? photos.photo?.[0] : allPhotos[0],
    photoByStep,
    photoFileIds: input.kind === "downtime" ? photos.photos || [] : allPhotos,
    check: server.check,
    extraction: server.extraction,
  };
}

/** The bot's review card, made safe to show on the page. */
export function previewHtml(state: AssetFlowState): string {
  return safePromptHtml(assetPreview(state)).replace(/\n/g, "<br>");
}

export const DOWNTIME_CELL = cellKey;
