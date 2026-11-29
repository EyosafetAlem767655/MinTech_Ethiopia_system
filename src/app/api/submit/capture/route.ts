import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/sql";
import { isResponse, requireSubmitor } from "@/lib/submitor-api";
import { canUse } from "@/lib/submitor-auth";
import { insertRow } from "@/lib/insert";
import { HR_KINDS, type HrKind } from "@/lib/positions";
import { eatDateKey, logActivity } from "@/lib/bot-auth";

export const dynamic = "force-dynamic";

/**
 * POST { cap: "daily_report" | "hr", hrKind?, text, photos? } — the free-text
 * reports, saved to the same tables as the bot's (daily_reports, hr_reports).
 * Web photos are stored files, so they go in `photo_file_ids`.
 */
export async function POST(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  const body = await req.json().catch(() => ({}));
  const cap = String(body?.cap || "");
  if (cap !== "daily_report" && cap !== "hr") return NextResponse.json({ error: "Unknown report." }, { status: 400 });
  if (!canUse(user, cap)) return NextResponse.json({ error: "⛔ ፈቃድ የለዎትም። · Not allowed." }, { status: 403 });
  const text = String(body?.text || "").trim().slice(0, 8000);
  if (!text) return NextResponse.json({ error: "ሪፖርቱን ይፃፉ። · Write the report." }, { status: 400 });

  const ids = (Array.isArray(body?.photos) ? body.photos : []).map(String).filter((x: string) => /^[0-9a-f-]{36}$/i.test(x));
  const own = ids.length
    ? (await sql<{ id: string }[]>`select id from stored_files where id = any(${ids}::uuid[]) and filename like ${`submitor/${user.id}/%`}`).map((r) => String(r.id))
    : [];

  let row: { id: string };
  let detail: string;
  if (cap === "daily_report") {
    row = await insertRow(
      "daily_reports",
      { user_id: user.id, full_name: user.fullName, positions: user.positions, date_key: eatDateKey(), text, photo_file_ids: own, source: "app" },
      { source: "data-submitor" }
    );
    detail = `daily_report ${row.id}`;
  } else {
    const kind = (Object.keys(HR_KINDS).includes(String(body?.hrKind)) ? body.hrKind : "customer_contact") as HrKind;
    row = await insertRow("hr_reports", { user_id: user.id, full_name: user.fullName, kind, text, photo_file_ids: own }, { source: "data-submitor" });
    detail = `hr ${row.id}`;
  }
  await logActivity({ chatId: "web", actor: user.fullName, userId: user.id, positions: user.positions, audience: "internal", action: "submission", detail, meta: { via: "data_submitor" } });
  return NextResponse.json({ ok: true, title: cap === "daily_report" ? "📝 የቀኑ ሪፖርት" : "👥 HR ሪፖርት" });
}
