import sql from "@/lib/sql";
import { BAG_STOCK_KEY, WHT_PENDING_KEY, oldBagPriceKey, type AssetFlowKind } from "@/lib/asset-flows";
import { INVOICES_KEY, encodeInvoices, openCreditInvoices } from "@/lib/credit-bot";
import { LOADS_KEY, encodeLoads, openRmLoads } from "@/lib/rm-credit";
import { MACHINES_KEY, recentMachines } from "@/lib/machines";
import { reconcileBags } from "@/lib/stock-reconciliation";
import { monthPrices } from "@/lib/month-prices";
import { monthLabel } from "@/lib/finance-report";
import { BAG_KIND_KEYS, isCompanyBagKey } from "@/lib/products";

/**
 * How a guided report opens — shared by the Telegram bot and the web Data
 * Submitter, so both doors start a report from the same facts.
 */

/** Menu capability → guided flow. The 🛒 button keeps its old kind name. */
export const ASSET_FLOW_BY_CAP: Record<string, AssetFlowKind | undefined> = {
  raw_material_received: "raw_material",
  purchase: "tool_request",
  pp_bag_damage: "pp_bag_damage",
  production_report: "production_daily",
  pp_bag_used: "pp_bag_used",
  whiteness_check: "whiteness_check",
  store_count: "store_count",
  pp_bag_receipt: "pp_bag_receipt",
  downtime: "downtime",
  credit_payment: "credit_payment",
  base_balance: "base_balance",
  store_issue: "store_issue",
  grv: "grv",
  price_list: "price_list",
  pp_bag_price: "pp_bag_price",
  rm_credit_purchase: "rm_credit_purchase",
  rm_credit_payment: "rm_credit_payment",
  item_purchase: "item_purchase",
  stationery_issue: "stationery_issue",
  wht_holder: "wht_holder",
  sales_report: "sales_invoice",
};

export type FlowSeed =
  | { ok: true; draft: Record<string, string | number> }
  | { ok: false; message: string };

/**
 * The facts a flow carries from its first question: whatever is unpaid RIGHT
 * NOW, the customers waiting on a WHT receipt, the machines already named, the
 * bags in stock, last month's prices. Read once here rather than at each step,
 * so the person is not offered something that changed while they typed.
 *
 * A flow with nothing to collect against is refused with the reason.
 */
export async function seedFlowDraft(kind: AssetFlowKind): Promise<FlowSeed> {
  const draft: Record<string, string | number> = {};
  if (kind === "credit_payment") {
    const open = await openCreditInvoices().catch(() => []);
    if (open.length === 0) return { ok: false, message: "✅ አሁን ያልተከፈለ የብድር ሽያጭ የለም።" };
    draft[INVOICES_KEY] = encodeInvoices(open);
  }
  if (kind === "rm_credit_payment") {
    const open = await openRmLoads().catch(() => []);
    if (open.length === 0) return { ok: false, message: "✅ አሁን ያልተከፈለ የጥሬ ዕቃ ብድር የለም።" };
    draft[LOADS_KEY] = encodeLoads(open);
  }
  // A sale to a customer already waiting on a WHT receipt adds to their
  // follow-up instead of asking for their phone again.
  if (kind === "sales_invoice") {
    const pending = await sql<{ id: string; company: string }[]>`
      select id, company from wht_holders where status = 'pending' order by created_at desc limit 300
    `.catch(() => []);
    draft[WHT_PENDING_KEY] = JSON.stringify(pending.map((h) => ({ id: String(h.id), company: h.company })));
  }
  if (kind === "store_issue" || kind === "tool_request") {
    draft[MACHINES_KEY] = JSON.stringify(await recentMachines().catch(() => []));
  }
  // PP bags used or damaged can only be bags in stock.
  if (kind === "pp_bag_used" || kind === "pp_bag_damage") {
    const check = await reconcileBags().catch(() => null);
    const inStock = (check?.rows ?? [])
      .filter((r) => isCompanyBagKey(r.key))
      .map((r) => ({ key: r.key, label: r.label, qty: r.counted ?? r.expected }))
      .filter((b) => b.qty > 0);
    draft[BAG_STOCK_KEY] = JSON.stringify(inStock);
  }
  // The bag price block opens with this month's prices already in it.
  if (kind === "pp_bag_price") {
    const { prices } = await monthPrices(monthLabel()).catch(() => ({ prices: {} as Record<string, number> }));
    for (const [k, v] of Object.entries(prices)) {
      if ((BAG_KIND_KEYS as readonly string[]).includes(k) && Number(v) > 0) draft[oldBagPriceKey(k)] = Number(v);
    }
  }
  return { ok: true, draft };
}
