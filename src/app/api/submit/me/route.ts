import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/sql";
import { isResponse, requireSubmitor } from "@/lib/submitor-api";
import { loadDraft, submitorCapabilities } from "@/lib/submitor-auth";
import { HR_KINDS, positionLabelsAm } from "@/lib/positions";
import { FLOW_TITLE, type AssetFlowKind } from "@/lib/flow-titles";
import { ASSET_FLOW_BY_CAP } from "@/lib/flow-start";

export const dynamic = "force-dynamic";

/** Who is logged in, what they may file (the bot menu's own list), their unfinished report, and today's submissions. */
export async function GET(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;

  const caps = submitorCapabilities(user).map((c) => ({
    key: c.key,
    button: c.button,
    en: c.en,
    mode: c.captureMode,
    question: c.question,
    input: c.input,
    flow: ASSET_FLOW_BY_CAP[c.key] ?? null,
  }));

  // A sales reporter's last SALE date, shown on the Sales tile.
  let lastSale: string | null = null;
  if (caps.some((c) => c.key === "sales_report")) {
    const [row] = await sql<{ day: string | null }[]>`
      select to_char(max((date at time zone 'Africa/Addis_Ababa')::date), 'YYYY-MM-DD') as day
        from sales_invoices where lower(trim(reported_by)) = lower(trim(${user.fullName}))
    `.catch(() => []);
    lastSale = row?.day ?? null;
  }

  const draft = await loadDraft(user.id);
  const draftInfo = draft
    ? {
        kind: draft.kind,
        title: FLOW_TITLE[draft.kind as AssetFlowKind] || draft.kind,
        updatedAt: draft.updatedAt,
      }
    : null;

  const today = await sql<{ detail: string | null; created_at: Date }[]>`
    select detail, created_at from bot_activity
     where action = 'submission' and lower(trim(actor)) = lower(trim(${user.fullName}))
       and (created_at at time zone 'Africa/Addis_Ababa')::date = (now() at time zone 'Africa/Addis_Ababa')::date
     order by created_at desc limit 30
  `.catch(() => []);

  return NextResponse.json({
    user: { name: user.fullName, positions: positionLabelsAm(user.positions) },
    caps,
    hrKinds: Object.entries(HR_KINDS).map(([key, k]) => ({ key, button: k.button, en: k.en, question: k.question })),
    draft: draftInfo,
    lastSale,
    today: today.map((t) => {
      const kind = String(t.detail || "").split(" ")[0];
      return { title: FLOW_TITLE[kind as AssetFlowKind] || kind, at: t.created_at };
    }),
  });
}
