import { NextRequest, NextResponse } from "next/server";
import { isResponse, requireSubmitor } from "@/lib/submitor-api";

export const dynamic = "force-dynamic";

/** Activity on the page keeps the session alive (sent at most every 30 s while someone is typing). */
export async function POST(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;
  return NextResponse.json({ ok: true });
}
