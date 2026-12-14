import { NextRequest, NextResponse } from "next/server";
import { isResponse, requireSubmitor } from "@/lib/submitor-api";
import { canUse } from "@/lib/submitor-auth";
import { SALES_MANAGER_CAP, approveSale, invoiceToDraft, pendingSales, saleById, salesOfDay, saveEditedSale, yesterdayEat } from "@/lib/sales-review";
import { SALES_KEYS, salesProductKey } from "@/lib/sales-invoice";
import { normaliseTin } from "@/lib/sales-invoice";
import { DELIVERY_PRODUCTS, productLabel } from "@/lib/products";
import { logActivity } from "@/lib/bot-auth";

export const dynamic = "force-dynamic";

/**
 * The 📋 Sales data manager on the web: a day's sales, each approved or
 * corrected — the same `approveSale` / `saveEditedSale` the bot uses, so the
 * WHT is worked out again and the sale is marked reviewed the same way.
 */
export async function GET(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  if (!canUse(user, SALES_MANAGER_CAP)) return NextResponse.json({ error: "⛔ ፈቃድ የለዎትም። · Not allowed." }, { status: 403 });
  // Every sale still to review from the last 30 days (owner, 14 Dec 2026).
  if (req.nextUrl.searchParams.get("pending")) {
    return NextResponse.json({
      pending: true,
      products: DELIVERY_PRODUCTS.map((code) => ({ code, label: productLabel(code) })),
      sales: await pendingSales(30),
    });
  }
  const day = String(req.nextUrl.searchParams.get("day") || yesterdayEat());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NextResponse.json({ error: "Bad day." }, { status: 400 });
  const sales = await salesOfDay(day);
  return NextResponse.json({
    day,
    products: DELIVERY_PRODUCTS.map((code) => ({ code, label: productLabel(code) })),
    sales,
  });
}

export async function POST(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  if (!canUse(user, SALES_MANAGER_CAP)) return NextResponse.json({ error: "⛔ ፈቃድ የለዎትም። · Not allowed." }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const id = String(body?.id || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Bad sale." }, { status: 400 });
  const sale = await saleById(id);
  if (!sale) return NextResponse.json({ error: "ሽያጩ አልተገኘም · Sale not found." }, { status: 404 });

  if (body?.action === "approve") {
    await approveSale(id, user.fullName);
    await logActivity({ chatId: "web", actor: user.fullName, userId: user.id, positions: user.positions, audience: "internal", action: "sales_review", detail: `approved ${id}` });
    return NextResponse.json({ ok: true, sale: await saleById(id) });
  }

  if (body?.action === "edit") {
    const e = body?.sale || {};
    const d = invoiceToDraft(sale);
    if (typeof e.customer === "string" && e.customer.trim()) d[SALES_KEYS.customer] = e.customer.trim().slice(0, 120);
    for (const key of ["cash", "credit"] as const) {
      if (e[key] === undefined || e[key] === "") continue;
      const v = Number(String(e[key]).replace(/,/g, ""));
      if (!isFinite(v) || v < 0) return NextResponse.json({ error: `${key}: ቁጥር ይፃፉ · not a number` }, { status: 400 });
      d[key === "cash" ? SALES_KEYS.invoiceCash : SALES_KEYS.invoiceCredit] = v;
    }
    if (typeof e.receiptNo === "string" && e.receiptNo.trim()) d[SALES_KEYS.deliveryNo] = e.receiptNo.trim();
    if (typeof e.tin === "string") {
      const t = normaliseTin(e.tin.trim() || "-");
      if (!t.ok) return NextResponse.json({ error: t.error }, { status: 400 });
      d[SALES_KEYS.tin] = t.value;
    }
    for (const code of DELIVERY_PRODUCTS) {
      const raw = e.products?.[code];
      if (raw === undefined || raw === "") continue;
      const v = Number(String(raw).replace(/,/g, ""));
      if (!isFinite(v) || v < 0) return NextResponse.json({ error: `${productLabel(code)}: ቁጥር ይፃፉ · not a number` }, { status: 400 });
      d[salesProductKey(code)] = v;
    }
    try {
      await saveEditedSale(id, d, user.fullName);
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
    }
    await logActivity({ chatId: "web", actor: user.fullName, userId: user.id, positions: user.positions, audience: "internal", action: "sales_review", detail: `edited ${id}` });
    return NextResponse.json({ ok: true, sale: await saleById(id) });
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
