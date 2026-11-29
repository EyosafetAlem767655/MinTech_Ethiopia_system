import { NextRequest, NextResponse } from "next/server";
import { isResponse, requireSubmitor } from "@/lib/submitor-api";
import { loadCustomStoreItems } from "@/lib/store-custom";
import { suggestStoreItems } from "@/lib/item-purchases";
import { itemLabel } from "@/lib/store-voucher";

export const dynamic = "force-dynamic";

/** GET ?q=bearing — store items for picking a voucher line's match by hand. */
export async function GET(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  await loadCustomStoreItems().catch(() => []);
  const q = String(req.nextUrl.searchParams.get("q") || "").slice(0, 80);
  const { exact, similar } = suggestStoreItems(q, 8);
  const list = [...(exact ? [exact] : []), ...similar.filter((s) => s.key !== exact?.key)];
  return NextResponse.json({ items: list.map((it) => ({ key: it.key, label: itemLabel(it), unit: it.unit })) });
}
