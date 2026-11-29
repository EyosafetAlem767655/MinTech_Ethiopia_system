import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/sql";
import { errorText, isResponse, requireSubmitor } from "@/lib/submitor-api";
import { canUse, dropDraft, loadDraft, saveDraft } from "@/lib/submitor-auth";
import { CAPABILITIES, type CapabilityKey } from "@/lib/positions";
import { classifyIngestion, type IngestionExtraction } from "@/lib/llm";
import { saveExtractedRecord } from "@/lib/ingest-save";
import { loadImage } from "@/lib/images";
import { getFileBytes } from "@/lib/storage";
import { spreadsheetToText } from "@/lib/spreadsheet";
import { logActivity } from "@/lib/bot-auth";
import { logError } from "@/lib/errors";
import { safePromptHtml } from "@/lib/flow-web";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * The AI document reports (🧾 receipt, 🛡️ damage claim, 🧾 purchase items…),
 * as a conversation, exactly as the bot runs them: a photo, sheet or text is
 * read by `classifyIngestion`; if something is missing it asks, and once
 * complete the record is saved by the bot's own `saveExtractedRecord`.
 */

interface IngestState {
  capKey: string;
  docType?: string;
  extracted: Record<string, unknown>;
  missing: string[];
  history: { role: "user" | "assistant"; content: string }[];
  fileId?: string;
  needsPhoto: boolean;
}

const json = (b: unknown, s = 200) => NextResponse.json(b, { status: s });

export async function POST(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  const body = await req.json().catch(() => ({}));
  const action = String(body?.action || "");

  if (action === "start") {
    const capKey = String(body?.cap || "");
    const cap = CAPABILITIES[capKey as CapabilityKey];
    if (!cap || cap.captureMode !== "llm") return json({ error: "Unknown report." }, 400);
    if (!canUse(user, capKey)) return json({ error: "⛔ ፈቃድ የለዎትም። · Not allowed." }, 403);
    const state: IngestState = {
      capKey,
      docType: cap.docType,
      extracted: {},
      missing: [],
      history: [{ role: "assistant", content: cap.question }],
      needsPhoto: cap.input === "photo",
    };
    await saveDraft(user.id, `ingest:${capKey}`, state as unknown as Record<string, unknown>);
    return json({ question: safePromptHtml(cap.question), needsPhoto: state.needsPhoto });
  }

  const draft = await loadDraft(user.id);
  if (!draft || !draft.kind.startsWith("ingest:")) return json({ error: "ምንም ክፍት ሪፖርት የለም። · No report is open.", noDraft: true }, 409);
  const state = draft.state as unknown as IngestState;
  if (!canUse(user, state.capKey)) return json({ error: "⛔ ፈቃድ የለዎትም። · Not allowed." }, 403);

  if (action === "discard") {
    await dropDraft(user.id);
    return json({ ok: true });
  }
  if (action !== "send") return json({ error: "Unknown action." }, 400);

  const text = String(body?.text || "").trim().slice(0, 4000);
  const fileId = /^[0-9a-f-]{36}$/i.test(String(body?.fileId || "")) ? String(body.fileId) : "";
  if (fileId) {
    const [own] = await sql<{ id: string; content_type: string }[]>`
      select id, content_type from stored_files where id = ${fileId}::uuid and filename like ${`submitor/${user.id}/%`}
    `;
    if (!own) return json({ error: "File not found." }, 404);
  }
  if (!text && !fileId) return json({ error: "ፎቶ ወይም ጽሑፍ ይላኩ · Send a photo or a message." }, 400);
  if (state.needsPhoto && !fileId && !state.fileId) {
    return json({ question: "📷 ፎቶ ያስፈልጋል። ፎቶውን ይጫኑ — ዝርዝሩን ከፎቶው ጋር ይፃፉ። · A photo is required." });
  }

  try {
    let extraction: IngestionExtraction;
    const prior = { docType: state.docType, fields: state.extracted, missing: state.missing };
    let sheetText = "";
    let image: { base64: string; contentType: string } | null = null;
    if (fileId) {
      const file = await getFileBytes(fileId);
      const isSheet = file && !/^image\//.test(file.contentType);
      if (isSheet && file) sheetText = await spreadsheetToText(file.buffer).catch(() => "");
      else image = await loadImage(fileId);
      if (!sheetText && !image) return json({ error: "⚠️ ፋይሉን ማንበብ አልተቻለም። · Could not read that file." }, 422);
    }
    if (sheetText) {
      state.history.push({ role: "user", content: sheetText.slice(0, 4000) });
      extraction = await classifyIngestion({ text: [text, sheetText].filter(Boolean).join("\n\n"), priorDraft: prior, history: state.history });
    } else if (image) {
      if (text) state.history.push({ role: "user", content: text });
      extraction = await classifyIngestion({ imageBase64: image.base64, imageContentType: image.contentType, text: text || undefined, priorDraft: prior, history: state.history });
      state.fileId = fileId;
    } else {
      state.history.push({ role: "user", content: text });
      extraction = await classifyIngestion({ text, priorDraft: prior, history: state.history });
    }
    // The person chose the report from their own menu; the AI must not reclassify it.
    const docType = state.docType || extraction.docType;

    if (extraction.complete) {
      const { reply, ref } = await saveExtractedRecord(
        { ...extraction, docType: docType as IngestionExtraction["docType"] },
        { fileId: state.fileId, userName: user.fullName, source: "app" }
      );
      if (ref) {
        await logActivity({
          chatId: "web",
          actor: user.fullName,
          userId: user.id,
          positions: user.positions,
          audience: "internal",
          action: "submission",
          detail: `${docType} ${ref.id}`,
          meta: { via: "data_submitor", table: ref.table },
        });
        await dropDraft(user.id);
      }
      return json({ done: Boolean(ref), reply: safePromptHtml(reply) });
    }
    state.docType = docType;
    state.extracted = extraction.fields;
    state.missing = extraction.missing;
    state.history.push({ role: "assistant", content: extraction.question });
    await saveDraft(user.id, draft.kind, state as unknown as Record<string, unknown>);
    return json({ question: safePromptHtml(extraction.question) });
  } catch (e) {
    await logError({ source: "data-submitor", kind: "ingest_failed", message: errorText(e), actor: user.fullName }).catch(() => {});
    return json({ error: "⚠️ ማንበብ አልተቻለም። ቆይተው ይሞክሩ። · Could not process that, try again." }, 500);
  }
}
