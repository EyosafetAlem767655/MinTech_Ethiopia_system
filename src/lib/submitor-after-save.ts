import sql from "@/lib/sql";
import { runAfter } from "@/lib/after";
import { damagePiles, type AssetFlowState } from "@/lib/asset-flows";
import { whitenessAlert } from "@/lib/whiteness-alert";
import { processPpDamageReport } from "@/lib/pp-bag-damage";
import { chosenInvoice } from "@/lib/credit-bot";
import { PART_LABEL, draftAllocation, loadRemaining } from "@/lib/rm-credit";
import { SETTLED_TOLERANCE_ETB } from "@/lib/credit";
import { reconcileBags } from "@/lib/stock-reconciliation";

/**
 * What the bot does after a report is saved, for the web Data Submitter: the
 * same background checks (whiteness alert, PP damage photo check) and the same
 * notes (what a collection leaves owing, the bag balance) — returned as text
 * for the success screen instead of sent as Telegram messages.
 */

const money = (n: number) => Math.round(n).toLocaleString("en-US");

export async function afterWebSave(state: AssetFlowState, saved: { id: string; table: string }): Promise<string[]> {
  const notes: string[] = [];
  const d = state.draft;

  if (state.kind === "whiteness_check") runAfter(whitenessAlert(saved.id));

  if (state.kind === "pp_bag_damage") {
    const piles = damagePiles(d, state.photoByStep || {});
    if (piles.length > 0) {
      runAfter(
        processPpDamageReport(saved.id, piles, String(d.reason || "")).then(
          () => undefined,
          (e) => console.error("web PP damage check failed:", e)
        )
      );
      notes.push("🔎 ፎቶዎቹ በጀርባ በኩል እየተጣሩ ነው። · The photos are being checked in the background.");
    }
  }

  if (state.kind === "credit_payment") {
    const invoiceId = chosenInvoice(d)?.id || "";
    if (invoiceId) {
      const [row] = await sql<{ customer: string; credit: string; paid: string }[]>`
        select i.customer, i.invoice_credit as credit,
               coalesce((select sum(p.amount) from sales_credit_payments p where p.invoice_id = i.id), 0) as paid
          from sales_invoices i where i.id = ${invoiceId}::uuid
      `.catch(() => []);
      if (row) {
        const left = Math.round(((Number(row.credit) || 0) - (Number(row.paid) || 0)) * 100) / 100;
        notes.push(
          left <= SETTLED_TOLERANCE_ETB
            ? `✅ ${row.customer} — ይህ ሽያጭ ሙሉ በሙሉ ተከፍሏል። · Fully paid.`
            : `💳 ${row.customer} — የሚቀር: ${money(left)} ብር · Still owed: ${money(left)} ETB`
        );
      }
    }
  }

  if (state.kind === "rm_credit_payment") {
    const items = draftAllocation(d).rows.filter((r) => r.amount > 0).map((r) => r.item);
    const lefts = await Promise.all(items.map((o) => loadRemaining(o.load.id, o.part).catch(() => null)));
    items.forEach((o, i) => {
      const left = lefts[i];
      const what = `${o.who} · ${o.load.truckPlate || o.load.date} · ${PART_LABEL[o.part]}`;
      if (left === null) notes.push(`• ${what}`);
      else notes.push(left <= 1 ? `✅ ${what} — ሙሉ በሙሉ ተከፍሏል።` : `⏳ ${what} — የሚቀር: ${money(left)} ብር`);
    });
  }

  if (state.kind === "pp_bag_receipt") {
    const rec = await reconcileBags().catch(() => null);
    if (rec) {
      const lines = rec.rows
        .filter((r) => r.received > 0 || r.expected > 0)
        .map((r) => `${r.label}: ${money(r.expected)}${r.counted === null ? "" : ` · ተቆጥሯል ${money(r.counted)}`}`);
      if (lines.length) notes.push(`📦 የከረጢት ሒሳብ · ${rec.month}`, ...lines);
    }
  }

  return notes;
}
