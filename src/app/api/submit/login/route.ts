import { NextRequest, NextResponse } from "next/server";
import { setSubmitorCookie, submitorLogin } from "@/lib/submitor-auth";
import { logError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** POST { name, password } → a fresh 2-minute-idle session on this device. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const name = String(body?.name || "").trim().slice(0, 120);
  const password = String(body?.password || "").slice(0, 200);
  if (!name || !password) {
    return NextResponse.json({ error: "ስም እና የይለፍ ቃል ያስገቡ። · Enter your name and password." }, { status: 400 });
  }
  try {
    const r = await submitorLogin(name, password, req);
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
    const res = NextResponse.json({ ok: true, user: { name: r.user.fullName, positions: r.user.positions } });
    setSubmitorCookie(res, r.cookie);
    return res;
  } catch (e) {
    await logError({ source: "data-submitor", kind: "login_failed", message: e instanceof Error ? e.message : String(e) }).catch(() => {});
    return NextResponse.json({ error: "⚠️ መግባት አልተቻለም። ቆይተው ይሞክሩ። · Could not log in right now." }, { status: 500 });
  }
}
