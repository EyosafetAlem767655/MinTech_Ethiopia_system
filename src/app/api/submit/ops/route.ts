import { NextRequest, NextResponse } from "next/server";
import { isResponse, requireSubmitor } from "@/lib/submitor-api";
import { canUse } from "@/lib/submitor-auth";
import { opsDateLabel, upsertOpsDay } from "@/lib/ops-report";
import { COMPANY_BAG_KINDS, PRODUCT_ORDER, bagLabel, productLabel } from "@/lib/products";
import { logActivity } from "@/lib/bot-auth";

export const dynamic = "force-dynamic";

const SECTIONS = ["delivered", "received", "stock"] as const;

/** GET — the rows the ops table shows: products and company bag kinds. */
export async function GET(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  return NextResponse.json({
    products: PRODUCT_ORDER.map((code) => ({ code, label: productLabel(code) })),
    bags: COMPANY_BAG_KINDS.map((k) => ({ size: k.size, colour: k.colour, label: bagLabel(k.size, k.colour) })),
  });
}

/**
 * POST { date, delivered, received, stock, bags } — one day of the 📋 ops
 * report, as a table rather than a pasted block, merged into the day exactly
 * as the pasted report is (upsertOpsDay): a section left empty keeps what the
 * day already holds.
 */
export async function POST(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  if (!canUse(user, "ops")) return NextResponse.json({ error: "⛔ ፈቃድ የለዎትም። · Not allowed." }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const day = String(body?.date || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return NextResponse.json({ error: "ቀን ይምረጡ · Pick a date." }, { status: 400 });
  const date = new Date(`${day}T00:00:00Z`);

  const maps: Record<(typeof SECTIONS)[number], Record<string, number>> = { delivered: {}, received: {}, stock: {} };
  for (const s of SECTIONS) {
    for (const code of PRODUCT_ORDER) {
      const raw = body?.[s]?.[code];
      if (raw === undefined || raw === null || String(raw).trim() === "") continue;
      const n = Number(String(raw).replace(/,/g, ""));
      if (!isFinite(n) || n < 0) return NextResponse.json({ error: `${productLabel(code)}: ቁጥር ይፃፉ · not a number` }, { status: 400 });
      maps[s][code] = n;
    }
  }
  const bags: Record<string, Record<string, number>> = { kg25: {}, kg40: {} };
  for (const k of COMPANY_BAG_KINDS) {
    const raw = body?.bags?.[k.size]?.[k.colour];
    if (raw === undefined || raw === null || String(raw).trim() === "") continue;
    const n = Number(String(raw).replace(/,/g, ""));
    if (!isFinite(n) || n < 0) return NextResponse.json({ error: `${bagLabel(k.size, k.colour)}: ቁጥር ይፃፉ · not a number` }, { status: 400 });
    bags[k.size][k.colour] = n;
  }
  const filled =
    SECTIONS.some((s) => Object.keys(maps[s]).length > 0) || Object.keys(bags.kg25).length + Object.keys(bags.kg40).length > 0;
  if (!filled) return NextResponse.json({ error: "ቢያንስ አንድ ቁጥር ያስገቡ · Enter at least one figure." }, { status: 400 });

  const label = opsDateLabel(date);
  const { inserted } = await upsertOpsDay({
    dateLabel: label,
    date,
    reportedBy: user.fullName,
    ...maps,
    bags,
    rawText: "Data Submitter (web)",
    source: "app",
  });
  await logActivity({
    chatId: "web",
    actor: user.fullName,
    userId: user.id,
    positions: user.positions,
    audience: "internal",
    action: "submission",
    detail: "ops",
    meta: { via: "data_submitor", day: label, inserted },
  });
  return NextResponse.json({ ok: true, title: "📋 የክንውን ሪፖርት", notes: [`${label}: ${inserted ? "አዲስ ቀን ተመዝግቧል · new day saved" : "ቀኑ ተሻሽሏል · day updated"}`] });
}
