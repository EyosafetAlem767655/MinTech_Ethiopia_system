import { NextRequest, NextResponse } from "next/server";
import { setSubmitorCookie, submitorSession, type SubmitorUser } from "@/lib/submitor-auth";

/** Shared by every /api/submit route: the person, or a 401 that tells the page to show the login. */
export async function requireSubmitor(req: NextRequest): Promise<SubmitorUser | NextResponse> {
  // Only JSON / form posts from this site: a cross-site form cannot reach here
  // with the strict cookie, and a missing Origin is a same-origin fetch.
  const origin = req.headers.get("origin");
  if (origin && req.method !== "GET") {
    try {
      if (new URL(origin).host !== req.headers.get("host")) {
        return NextResponse.json({ error: "Bad origin" }, { status: 403 });
      }
    } catch {
      return NextResponse.json({ error: "Bad origin" }, { status: 403 });
    }
  }
  const s = await submitorSession(req);
  if (!s.ok) {
    const res = NextResponse.json(
      {
        error:
          s.reason === "expired"
            ? "⏱ ለ2 ደቂቃ ምንም ስላልተደረገ ወጥተዋል። እንደገና ይግቡ። · Logged out after 2 minutes idle."
            : s.reason === "revoked"
              ? "🔐 መለያዎ ተዘግቷል ወይም ተቀይሯል። · Your access was changed."
              : "🔐 እባክዎ ይግቡ። · Please log in.",
        loggedOut: true,
      },
      { status: 401 }
    );
    setSubmitorCookie(res, null);
    return res;
  }
  return s.user;
}

export const isResponse = (v: unknown): v is NextResponse => v instanceof NextResponse;

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
