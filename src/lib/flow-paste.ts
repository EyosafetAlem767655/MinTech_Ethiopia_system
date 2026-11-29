import { GRADE1_PASTE_STEP, storeGroupOfStep, type AssetFlowKind } from "@/lib/asset-flows";
import { parseGrade1Paste, parseProductionPaste } from "@/lib/production-paste";
import { parseFinancePaste } from "@/lib/finance-paste";
import { parseSalesPaste } from "@/lib/sales-invoice";
import { parseGrade1RawPaste, parseRawMaterialPaste } from "@/lib/raw-material-paste";
import { parsePpBagPaste } from "@/lib/pp-bag-paste";
import { parseStoreGroupPaste } from "@/lib/store-count-paste";

export interface ParsedBlock {
  values: Record<string, string | number>;
  invalid: string[];
  unknown: string[];
}

/**
 * The block a report step was answered with, read by that flow's own parser.
 *
 * Shared by the Telegram bot (a pasted template) and the web Data Submitter (a
 * table written back as the same "Name = value" lines), so both read a figure
 * with exactly the same rules. Each flow has its own parser: the production
 * template has two identically named product blocks, and the finance ones
 * carry "Talc" as both a brand and a raw material.
 */
export function parseFlowPaste(kind: AssetFlowKind, stepId: string, text: string): ParsedBlock {
  if (kind === "store_count") {
    const group = storeGroupOfStep(stepId);
    if (group) return parseStoreGroupPaste(group, text) as unknown as ParsedBlock;
  }
  const parsed =
    kind === "production_daily"
      ? stepId === GRADE1_PASTE_STEP
        ? parseGrade1Paste(text)
        : parseProductionPaste(text)
      : kind === "sales_invoice"
        ? parseSalesPaste(text)
        : kind === "raw_material"
          ? stepId === GRADE1_PASTE_STEP
            ? parseGrade1RawPaste(text)
            : parseRawMaterialPaste(text)
          : kind === "pp_bag_receipt"
            ? parsePpBagPaste(text)
            : parseFinancePaste(text, { usdRate: kind === "price_list" });
  return parsed as unknown as ParsedBlock;
}
