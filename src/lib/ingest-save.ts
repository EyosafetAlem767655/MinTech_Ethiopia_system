import sql, { first } from "@/lib/sql";
import { getFileBytes } from "@/lib/storage";
import { checkReceiptQRCode, verifyRequestLegitimacy, type IngestionExtraction } from "@/lib/llm";
import { insertRow } from "@/lib/insert";
import { loadImage } from "@/lib/images";
import { insertClaimPhotos, processClaimPhoto } from "@/lib/claims";
import { sendPurchaseDecisionRequest } from "@/lib/telegram";

/**
 * Saving what the AI read off a document (receipt, purchase request, damage
 * claim, purchase items) — shared by the Telegram bot and the web Data
 * Submitter. `fileId` is a Telegram file id or a stored-file uuid; both are
 * resolved by `loadImage` / `getFileBytes`.
 */

export interface SubmissionRef {
  table: string;
  id: string;
}

async function getPhotoBase64(fileId: string): Promise<{ base64: string; contentType: string } | null> {
  return loadImage(fileId);
}

/** Parse a report date string; falls back to now on anything unparseable. */
function parseReportDate(v: unknown): Date {
  const d = new Date(String(v ?? ""));
  return isNaN(d.getTime()) ? new Date() : d;
}

/** Fold an LLM `items` array (e.g. [{product,tons}]) into a { key: number } jsonb map. */
function itemsToMap(items: unknown, keyField: string, valField: string): Record<string, number> {
  const map: Record<string, number> = {};
  if (Array.isArray(items)) {
    for (const it of items) {
      const rec = it as Record<string, unknown>;
      const k = String(rec?.[keyField] ?? "").trim();
      const v = Number(rec?.[valField]);
      if (k && !isNaN(v)) map[k] = v;
    }
  }
  return map;
}

export async function saveExtractedRecord(
  extraction: IngestionExtraction,
  opts: { fileId?: string; userName: string; meta?: Record<string, unknown>; source?: "telegram" | "app" }
): Promise<{ reply: string; ref?: SubmissionRef }> {
  const f = extraction.fields as Record<string, any>;
  const source = opts.source ?? "telegram";

  switch (extraction.docType) {
    case "receipt": {
      if (!opts.fileId) {
        return { reply: "📷 ደረሰኝ ፎቶ ያስፈልጋል። QR ኮድ ያለው ኦፊሴላዊ ደረሰኝ ፎቶ ይላኩ።" };
      }

      const photo = await getPhotoBase64(opts.fileId);
      if (!photo) {
        return { reply: "📷 ፎቶ አልተገኘም። እባክዎ ድጋሚ ይሞክሩ።" };
      }

      const [qrCheck, legitimacy] = await Promise.all([
        checkReceiptQRCode(photo.base64, photo.contentType).catch(() => ({
          hasQRCode: true,
          confidence: 0,
          notes: "check_failed",
        })),
        verifyRequestLegitimacy(
          photo.base64,
          photo.contentType,
          "receipt",
          f.vendor ? `vendor: ${f.vendor}, amount: ${f.amount}` : undefined
        ).catch(() => undefined),
      ]);

      if (!qrCheck.hasQRCode) {
        return { reply: "❌ ፎቶው ላይ QR ኮድ አልተገኘም። እባክዎ QR ኮድ ያለው ኦፊሴላዊ ደረሰኝ ፎቶ ይላኩ።" };
      }

      const vendor = String(f.vendor || "Unknown vendor");
      const amount = Number(f.amount) || 0;
      const row = await insertRow(
        "receipts",
        {
          vendor,
          client: f.client ? String(f.client) : null,
          amount,
          category: f.category ? String(f.category) : null,
          receipt_date: f.receiptDate ? new Date(String(f.receiptDate)) : new Date(),
          tax_invoice_number: f.taxInvoiceNumber ? String(f.taxInvoiceNumber) : null,
          tg_file_id: opts.fileId || null,
          submitted_by: opts.userName,
          source,
          legitimacy: legitimacy ? sql.json(legitimacy as any) : null,
          meta: sql.json({ ...f, ...(opts.meta || {}) }),
        },
        { optional: ["tg_file_id"], source: "ingest-save" }
      );
      const legitimacyNote = legitimacy ? ` · ተዓማኒነት፦ ${legitimacy.score}%` : "";
      return {
        reply: `🧾 ደረሰኝ ተቀምጧል፦ <b>${vendor}</b> — ${amount.toLocaleString()} ETB${legitimacyNote}`,
        ref: { table: "receipts", id: row.id },
      };
    }

    case "purchase_request": {
      let legitimacy;
      if (opts.fileId) {
        const photo = await getPhotoBase64(opts.fileId);
        if (photo) {
          legitimacy = await verifyRequestLegitimacy(
            photo.base64,
            photo.contentType,
            "purchase_request",
            f.title ? `item: ${f.title}, amount: ${f.amount}` : undefined
          ).catch(() => undefined);
        }
      }
      const prTitle = String(f.title || "Purchase request");
      const prAmount = Number(f.amount) || 0;
      const prJustification = f.justification ? String(f.justification) : null;
      const pr = await insertRow(
        "purchase_requests",
        {
          title: prTitle,
          amount: prAmount,
          requested_by: opts.userName,
          justification: prJustification,
          tg_file_id: opts.fileId || null,
          source,
          status: "pending",
          legitimacy: legitimacy ? sql.json(legitimacy as any) : null,
        },
        { optional: ["tg_file_id"], source: "ingest-save" }
      );
      if (process.env.TELEGRAM_CEO_CHAT_ID) {
        await sendPurchaseDecisionRequest(process.env.TELEGRAM_CEO_CHAT_ID, {
          id: pr.id,
          title: prTitle,
          amount: prAmount,
          requestedBy: opts.userName,
          justification: prJustification || undefined,
        }).catch(() => {});
      }
      const legitimacyNote = legitimacy ? ` · ተዓማኒነት፦ ${legitimacy.score}%` : "";
      return {
        reply: `🛒 የግዢ ጥያቄ ተቀምጧል፦ <b>${prTitle}</b> — ${prAmount.toLocaleString()} ETB${legitimacyNote} · ለባለቤቱ ማሳወቂያ ተልኳል።`,
        ref: { table: "purchase_requests", id: pr.id },
      };
    }

    case "damage_claim": {
      if (!opts.fileId) return { reply: "📷 ፎቶ ያስፈልጋል። እባክዎ የተበላሹትን ከረጢቶች ፎቶ ከብዛቱ ጋር አብረው ይላኩ።" };

      const reportedCount = Number(f.quantity) || 0;
      if (!reportedCount) return { reply: "📝 የተበላሹትን ከረጢቶች ብዛት ያካትቱ።" };

      const file = await getFileBytes(opts.fileId);
      if (!file) return { reply: "❌ ፎቶው አልተገኘም። እባክዎ ድጋሚ ይላኩ።" };

      let lotId: string | null = null;
      if (f.lotCode) {
        const lot = first<{ id: string }>(await sql`
          select id from bag_lots where lower(lot_code) = lower(${String(f.lotCode).trim()}) limit 1
        `);
        if (lot) lotId = lot.id;
      }

      const processed = await processClaimPhoto(file.buffer, file.contentType, "bag", reportedCount);
      const flags = new Set<string>(["telegram_needs_cosign", ...processed.flags]);

      const [claim] = await sql<{ id: string }[]>`
        insert into damage_claims (lot_id, quantity, source, worker, flags, status, captured_at, trust_score, ai_counted_bags)
        values (${lotId}, ${reportedCount}, ${source}, ${opts.userName}, ${Array.from(flags)},
                'cosign_required', now(), ${processed.trustScore}, ${processed.photo.ai?.aiCountedBags ?? null})
        returning id
      `;
      await insertClaimPhotos(claim.id, [processed.photo]);

      const trustLevel =
        processed.trustScore >= 70 ? "ከፍተኛ" : processed.trustScore >= 40 ? "መካከለኛ" : "ዝቅተኛ";
      const aiNote =
        processed.photo.ai?.aiCountedBags !== null && processed.photo.ai?.aiCountedBags !== undefined
          ? ` · በ-AI የተቆጠረው፦ ${processed.photo.ai.aiCountedBags} ከረጢቶች`
          : "";
      const mismatchNote = flags.has("count_mismatch")
        ? "\n⚠️ የቁጥር አለመጣጣም ታይቷል — ተቆጣጣሪው ያረጋግጣል።"
        : "";
      return {
        reply:
          `🛡️ የ${reportedCount} ከረጢቶች ብልሽት ሪፖርት ተቀምጧል${aiNote}።\n` +
          `🔍 የ-AI እምነት ደረጃ፦ <b>${processed.trustScore}%</b> (${trustLevel})` +
          mismatchNote +
          `\n\nየተቆጣጣሪ ፊርማ ያስፈልጋል።`,
        ref: { table: "damage_claims", id: claim.id },
      };
    }

    case "purchase_items": {
      const description = String(f.description || f.title || "Purchase item");
      const amount = f.amount != null ? Number(f.amount) : null;
      const [row] = await sql<{ id: string }[]>`
        insert into purchase_item_reports (date, description, uom, qty, supplier, amount, cost_center, purchaser, reported_by, source)
        values (${parseReportDate(f.date)}, ${description}, ${f.uom ? String(f.uom) : null},
                ${f.qty != null ? Number(f.qty) : null}, ${f.supplier ? String(f.supplier) : null},
                ${amount}, ${f.costCenter ? String(f.costCenter) : null},
                ${f.purchaser ? String(f.purchaser) : opts.userName}, ${opts.userName}, ${source})
        returning id
      `;
      return {
        reply: `🧾 የግዢ ዕቃ ተቀምጧል፦ <b>${description}</b>${amount ? ` · ${Math.round(amount).toLocaleString()} ETB` : ""}።`,
        ref: { table: "purchase_item_reports", id: row.id },
      };
    }

    default:
      return { reply: "✅ ደርሷል። ከማውጫው (menu) ውስጥ የሪፖርት ዓይነት ይምረጡ።" };
  }
}

