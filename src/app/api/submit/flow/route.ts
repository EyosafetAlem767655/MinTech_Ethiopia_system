import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/sql";
import { errorText, isResponse, requireSubmitor } from "@/lib/submitor-api";
import { canUse, dropDraft, loadDraft, saveDraft, type SubmitorUser } from "@/lib/submitor-auth";
import { ASSET_FLOW_BY_CAP, seedFlowDraft } from "@/lib/flow-start";
import { RETIRED_FLOWS, saveAssetReport, type AssetFlowKind } from "@/lib/asset-flows";
import { FLOW_TITLE } from "@/lib/flow-titles";
import {
  cleanLines,
  describeFlow,
  previewHtml,
  toAssetState,
  type WebFlowInput,
  type WebFlowServerState,
  type WebLine,
} from "@/lib/flow-web";
import { afterWebSave } from "@/lib/submitor-after-save";
import { loadCustomStoreItems } from "@/lib/store-custom";
import { matchGrvLines } from "@/lib/store-match";
import { STORE_ITEM_BY_KEY } from "@/lib/store-items";
import { itemLabel } from "@/lib/store-voucher";
import { loadImages } from "@/lib/images";
import { analyseToolPhoto, extractDowntimeSheet } from "@/lib/llm";
import { setHoursCells } from "@/lib/downtime-sheet";
import { logActivity } from "@/lib/bot-auth";
import { logError } from "@/lib/errors";
import { saveFailureMessage } from "@/lib/save-failure";
import { recentSales } from "@/lib/sales-review";
import { SALES_KEYS, normaliseReceiptNo } from "@/lib/sales-invoice";
import { duplicateReceiptMessage, saleWithReceipt } from "@/lib/sales-receipt";

/** The company's latest sales (every reporter), by sale date, for the card above the form. */
async function recentFor(_user: SubmitorUser, kind: AssetFlowKind) {
  if (kind !== "sales_invoice") return undefined;
  const list = await recentSales(8).catch(() => []);
  return list.map((s) => ({
    day: s.day,
    receiptNo: s.receiptNo,
    customer: s.customer,
    total: s.cash + s.credit,
    submittedAt: s.submittedAt,
    reportedBy: s.reportedBy,
  }));
}

export const dynamic = "force-dynamic";
// The AI steps (voucher matching, the downtime sheet, the tool photo) can take a while.
export const maxDuration = 120;

interface StoredDraft {
  input: WebFlowInput;
  server: WebFlowServerState;
}

const json = (body: unknown, status = 200) => NextResponse.json(body, { status });

/** The capability that opens this flow — what the person must be allowed to file. */
function capOfKind(kind: AssetFlowKind): string | null {
  return Object.entries(ASSET_FLOW_BY_CAP).find(([, k]) => k === kind)?.[0] ?? null;
}

/** Photos the page names, kept only if this person uploaded them from the Data Submitter. */
async function ownPhotos(user: SubmitorUser, photos: WebFlowInput["photos"]): Promise<Record<string, string[]>> {
  const all = Object.values(photos || {}).flat().filter((x) => /^[0-9a-f-]{36}$/i.test(String(x)));
  if (all.length === 0) return {};
  const rows = await sql<{ id: string }[]>`
    select id from stored_files where id = any(${all}::uuid[]) and filename like ${`submitor/${user.id}/%`}
  `.catch(() => []);
  const mine = new Set(rows.map((r) => String(r.id)));
  const out: Record<string, string[]> = {};
  for (const [step, ids] of Object.entries(photos || {})) {
    const keep = (ids || []).filter((id) => mine.has(String(id))).slice(0, 6);
    if (keep.length) out[step] = keep;
  }
  return out;
}

function sanitizeInput(raw: unknown, kind: AssetFlowKind): WebFlowInput {
  const r = (raw || {}) as Partial<WebFlowInput>;
  const answers: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(r.answers || {})) {
    if (k.length > 80) continue;
    if (typeof v === "number" && isFinite(v)) answers[k] = v;
    else if (typeof v === "string") answers[k] = v.slice(0, 4000);
  }
  const tables: Record<string, Record<string, string>> = {};
  for (const [step, cells] of Object.entries(r.tables || {})) {
    if (!cells || typeof cells !== "object") continue;
    tables[step] = {};
    for (const [row, v] of Object.entries(cells)) tables[step][row] = String(v ?? "").slice(0, 60);
  }
  const lines: WebLine[] = Array.isArray(r.lines) ? (r.lines as WebLine[]).slice(0, 40) : [];
  const photos: Record<string, string[]> = {};
  for (const [step, ids] of Object.entries(r.photos || {})) if (Array.isArray(ids)) photos[step] = ids.map(String).slice(0, 6);
  return { kind, answers, tables, lines, photos };
}

/** Lines with the store item each was matched to, named for the page. */
function labelledLines(lines: ReturnType<typeof cleanLines>): WebLine[] {
  return lines.map((l) => {
    const item = l.match ? STORE_ITEM_BY_KEY.get(l.match) : undefined;
    return {
      name: l.name,
      desc: l.desc,
      qty: l.qty,
      cost: l.cost,
      machine: l.machine,
      match: l.match,
      matchLabel: item ? itemLabel(item) : undefined,
      how: l.how,
      unit: l.unit,
      group: l.group,
    };
  });
}

async function respondDescribed(user: SubmitorUser, input: WebFlowInput, server: WebFlowServerState, extra: Record<string, unknown> = {}) {
  input.photos = await ownPhotos(user, input.photos);
  const described = describeFlow(input, server);
  await saveDraft(user.id, input.kind, { input, server } as unknown as Record<string, unknown>);
  return json({ kind: input.kind, title: described.title, fields: described.fields, missing: described.missing, errors: described.errors, input, ...extra });
}

export async function POST(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  const body = await req.json().catch(() => ({}));
  const action = String(body?.action || "");

  // GRVs add store items; every list here must include them.
  await loadCustomStoreItems().catch(() => []);

  if (action === "start") {
    const cap = String(body?.cap || "");
    const kind = ASSET_FLOW_BY_CAP[cap];
    if (!kind || RETIRED_FLOWS.has(kind)) return json({ error: "Unknown report." }, 400);
    if (!canUse(user, cap)) return json({ error: "⛔ ይህን ሪፖርት የማስገባት ፈቃድ የለዎትም። · You may not file this report." }, 403);
    const seed = await seedFlowDraft(kind);
    if (!seed.ok) return json({ refused: seed.message });
    const input: WebFlowInput = { kind, answers: {}, tables: {}, lines: [], photos: {} };
    return respondDescribed(user, input, { seed: seed.draft }, { recent: await recentFor(user, kind) });
  }

  if (action === "discard") {
    await dropDraft(user.id);
    return json({ ok: true });
  }

  // A Submit tapped again after its report was saved: answered with the first save.
  if (action === "save") {
    const sid = String(body?.submissionId || "").slice(0, 80);
    const [already] = sid
      ? await sql<{ saved_table: string | null; saved_id: string | null }[]>`
          select saved_table, saved_id from submitor_saves where submission_id = ${sid} and user_id = ${user.id}
        `.catch(() => [])
      : [];
    if (already?.saved_id) return json({ ok: true, duplicate: true, saved: { table: already.saved_table, id: already.saved_id }, notes: [] });
  }

  // Everything else works on the report already open.
  const stored = (await loadDraft(user.id))?.state as unknown as StoredDraft | undefined;
  if (!stored?.input?.kind || !stored.server) return json({ error: "ምንም ክፍት ሪፖርት የለም። · No report is open.", noDraft: true }, 409);
  const kind = stored.input.kind;
  const cap = capOfKind(kind);
  if (!cap || !canUse(user, cap)) {
    await dropDraft(user.id);
    return json({ error: "⛔ ይህን ሪፖርት የማስገባት ፈቃድ የለዎትም። · You may not file this report." }, 403);
  }
  const server = stored.server;

  if (action === "resume") {
    return respondDescribed(user, stored.input, server, {
      lines: labelledLines(cleanLines(stored.input.lines)),
      recent: await recentFor(user, kind),
    });
  }

  const input = sanitizeInput(body?.input, kind);

  if (action === "describe") return respondDescribed(user, input, server);

  if (action === "review") {
    input.photos = await ownPhotos(user, input.photos);
    const described = describeFlow(input, server);
    await saveDraft(user.id, kind, { input, server } as unknown as Record<string, unknown>);
    // A receipt number another sale already has: said on the field, before Submit.
    if (kind === "sales_invoice" && !described.errors[SALES_KEYS.deliveryNo]) {
      const r = normaliseReceiptNo(String(input.answers[SALES_KEYS.deliveryNo] || ""));
      const clash = r.ok ? await saleWithReceipt(r.value).catch(() => null) : null;
      if (r.ok && clash) {
        const msg = duplicateReceiptMessage(r.value, clash);
        described.errors[SALES_KEYS.deliveryNo] = msg;
        for (const f of described.fields) if (f.id === SALES_KEYS.deliveryNo) f.error = msg;
      }
    }
    if (described.missing.length > 0 || Object.keys(described.errors).length > 0) {
      return json({ fields: described.fields, missing: described.missing, errors: described.errors, input });
    }
    return json({ fields: described.fields, missing: [], errors: {}, preview: previewHtml(toAssetState(input, server)), input });
  }

  if (action === "match") {
    // The bot's own matcher, on the lines as typed. A line already decided keeps its match.
    const lines = cleanLines(input.lines);
    if (lines.length === 0) return json({ error: "ዕቃ ያስገቡ · Add at least one item." }, 400);
    const result = await matchGrvLines(lines, { mode: kind === "store_issue" ? "issue" : "receive", noAi: true });
    if (!result.ok) {
      await logError({ source: "data-submitor", kind: "grv_match_failed", message: result.error, actor: user.fullName }).catch(() => {});
      return json({ error: "⚠️ ዕቃዎቹን ማገናኘት አልተቻለም። እያንዳንዱን በእጅ ይምረጡ ወይም ቆይተው ይሞክሩ። · Matching failed; pick each item by hand or try again." }, 502);
    }
    input.lines = labelledLines(result.data);
    return respondDescribed(user, input, server, { lines: input.lines });
  }

  if (action === "readDowntime") {
    input.photos = await ownPhotos(user, input.photos);
    const images = await loadImages(input.photos?.photos || []);
    if (images.length === 0) return json({ error: "📷 መጀመሪያ የሉሁን ፎቶ ይጫኑ። · Upload the sheet photo first." }, 400);
    const read = await extractDowntimeSheet(images, String(input.answers.month || "")).catch((e) => ({ ok: false as const, error: errorText(e) }));
    if (!read.ok) {
      server.extraction = { checked: false, confidence: 0, notes: "", unmatched: [], filled: [], error: read.error };
      await saveDraft(user.id, kind, { input, server } as unknown as Record<string, unknown>);
      return json({ error: "⚠️ ሉሁን ማንበብ አልተቻለም — ሰንጠረዡን በእጅ ይሙሉ። · Could not read the sheet; fill the grid by hand." }, 502);
    }
    const cells: Record<string, string | number> = {};
    setHoursCells(cells, read.data.rows);
    Object.assign(input.answers, cells);
    server.extraction = {
      checked: true,
      confidence: read.data.confidence,
      notes: read.data.notes,
      unmatched: read.data.unmatched.slice(0, 10),
      filled: read.data.rows.length ? ["rows"] : [],
    };
    return respondDescribed(user, input, server, {
      note: `✅ ${read.data.rows.length} መስመር ተነብቧል (${read.data.confidence}%)። ያረጋግጡ። · ${read.data.rows.length} line(s) read — please check.`,
    });
  }

  if (action === "checkToolPhoto") {
    input.photos = await ownPhotos(user, input.photos);
    const images = await loadImages([input.photos?.photo?.[0]]);
    server.check = images[0]
      ? await analyseToolPhoto(images[0], String(input.answers.title || ""), Number(input.answers.quantity) || undefined).catch(() => ({
          checked: false, plausible: false, confidence: 0, observations: "check failed",
        }))
      : { checked: false, plausible: false, confidence: 0, observations: "photo could not be read back" };
    return respondDescribed(user, input, server, { check: server.check });
  }

  if (action === "save") {
    const submissionId = String(body?.submissionId || "").slice(0, 80);
    if (!submissionId) return json({ error: "Missing submission id." }, 400);
    const [already] = await sql<{ saved_table: string | null; saved_id: string | null }[]>`
      select saved_table, saved_id from submitor_saves where submission_id = ${submissionId}
    `.catch(() => []);
    if (already) return json({ ok: true, duplicate: true, saved: { table: already.saved_table, id: already.saved_id }, notes: [] });

    input.photos = await ownPhotos(user, input.photos);
    const described = describeFlow(input, server);
    if (described.missing.length > 0 || Object.keys(described.errors).length > 0) {
      return json({ error: "⚠️ ያልተሞሉ መስኮች አሉ። · Some fields still need an answer.", missing: described.missing, errors: described.errors }, 400);
    }
    const state = toAssetState(input, server);
    // Claim the id first: a second tap while this one is saving is turned away.
    const claimed = await sql`
      insert into submitor_saves (submission_id, user_id, kind) values (${submissionId}, ${user.id}, ${kind})
      on conflict do nothing returning submission_id
    `;
    if (claimed.length === 0) return json({ error: "⏳ እየተመዘገበ ነው… · Already saving." }, 409);
    let saved: { id: string; table: string };
    try {
      saved = await saveAssetReport(state, user.fullName, { source: "app" });
    } catch (e) {
      await sql`delete from submitor_saves where submission_id = ${submissionId}`.catch(() => {});
      // A receipt number already on file is the reporter's to fix, not a system error.
      if (/already filed/.test(errorText(e))) return json({ error: errorText(e) }, 409);
      await logError({
        source: "data-submitor",
        kind: "submission_save_failed",
        message: errorText(e),
        detail: { flow: kind },
        actor: user.fullName,
      }).catch(() => {});
      return json({ error: saveFailureMessage(e, "⚠️ ሊመዘገብ አልቻለም። እባክዎ ድጋሚ ይሞክሩ። · Could not save; please try again.") }, 500);
    }
    await sql`update submitor_saves set saved_table = ${saved.table}, saved_id = ${saved.id} where submission_id = ${submissionId}`.catch(() => {});
    await logActivity({
      chatId: "web",
      actor: user.fullName,
      userId: user.id,
      positions: user.positions,
      audience: "internal",
      action: "submission",
      detail: `${kind} ${saved.id}`,
      meta: { via: "data_submitor" },
    });
    const notes = await afterWebSave(state, saved).catch(() => []);
    await dropDraft(user.id);
    return json({ ok: true, saved, title: FLOW_TITLE[kind], notes });
  }

  return json({ error: "Unknown action." }, 400);
}
