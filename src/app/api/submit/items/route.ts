import { NextRequest, NextResponse } from "next/server";
import { isResponse, requireSubmitor } from "@/lib/submitor-api";
import { loadCustomStoreItems } from "@/lib/store-custom";
import { suggestStoreItems } from "@/lib/item-purchases";
import { itemLabel } from "@/lib/store-voucher";
import { ADDED_GROUP, STORE_BLOCKS, STORE_GROUPS, allStoreItems } from "@/lib/store-items";

const UNITS = ["pcs", "l", "m", "roll", "pak", "kg", "set", "bottle", "drum", "tin", "berga", "pad", "ream"];

export const dynamic = "force-dynamic";

/** GET ?q=bearing — store items for picking a voucher line's match by hand. */
export async function GET(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  await loadCustomStoreItems().catch(() => []);
  // The whole store list by department and group, as the main system files it:
  // the voucher's item picker opens these as expandable sections.
  if (req.nextUrl.searchParams.get("catalog")) {
    const items = allStoreItems();
    const blocks: { key: string; label: string; groups: { key: string; label: string; items: { key: string; label: string; unit: string }[] }[] }[] = STORE_BLOCKS.map((b) => ({
      key: b.key,
      label: `${b.icon} ${b.label}`,
      groups: STORE_GROUPS.filter((g) => g.block === b.key).map((g) => ({
        key: g.key,
        label: g.label,
        items: items.filter((it) => it.group === g.key).map((it) => ({ key: it.key, label: itemLabel(it), unit: it.unit })),
      })),
    }));
    const added = items.filter((it) => it.group === ADDED_GROUP || !STORE_GROUPS.some((g) => g.key === it.group));
    if (added.length) {
      blocks.push({
        key: "added",
        label: "🆕 Added from vouchers",
        groups: [{ key: ADDED_GROUP, label: "Added", items: added.map((it) => ({ key: it.key, label: itemLabel(it), unit: it.unit })) }],
      });
    }
    return NextResponse.json({ blocks, units: UNITS });
  }
  const q = String(req.nextUrl.searchParams.get("q") || "").slice(0, 80);
  const { exact, similar } = suggestStoreItems(q, 8);
  const list = [...(exact ? [exact] : []), ...similar.filter((s) => s.key !== exact?.key)];
  return NextResponse.json({ items: list.map((it) => ({ key: it.key, label: itemLabel(it), unit: it.unit })) });
}
