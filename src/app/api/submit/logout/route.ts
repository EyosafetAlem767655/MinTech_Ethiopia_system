import { NextRequest, NextResponse } from "next/server";
import { endSession, setSubmitorCookie, submitorSession } from "@/lib/submitor-auth";
import { logActivity } from "@/lib/bot-auth";

export const dynamic = "force-dynamic";

/** POST { reason? } — ends the session. The unfinished report stays on the server for next time. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const reason = body?.reason === "idle" ? "idle" : "logout";
  const s = await submitorSession(req, false);
  if (s.ok) {
    await endSession(s.user.sessionId, reason);
    await logActivity({ chatId: "web", actor: s.user.fullName, userId: s.user.id, action: "logout", detail: `data_submitor ${reason}` });
  }
  const res = NextResponse.json({ ok: true });
  setSubmitorCookie(res, null);
  return res;
}
