import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { isResponse, requireSubmitor } from "@/lib/submitor-api";
import { PP_BAG_PHOTO_KIND, putFile } from "@/lib/storage";
import { logError } from "@/lib/errors";

export const dynamic = "force-dynamic";

const MAX_BYTES = 8 * 1024 * 1024;
const IMAGE = /^image\/(jpeg|png|webp|heic|heif)$/i;
const SHEET = /(spreadsheetml|ms-excel|csv)/i;

/**
 * POST multipart { file, flow } → a stored-file id for a report photo (or an
 * Excel sheet for the AI document reports).
 *
 * Owner, 29 Nov 2026: photos from the web are stored, and swept 90 days on like
 * every upload (storage.ts PHOTO_KEEP_DAYS). PP bag damage photos keep their own
 * kind so the duplicate-photo check still finds them. The file name records who
 * uploaded it, which is how a report is only ever given its own person's photos.
 */
export async function POST(req: NextRequest) {
  const user = await requireSubmitor(req);
  if (isResponse(user)) return user;

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const flow = String(form?.get("flow") || "");
  if (!file || typeof file === "string") return NextResponse.json({ error: "No file." }, { status: 400 });
  const type = file.type || "application/octet-stream";
  const isImage = IMAGE.test(type);
  const isSheet = SHEET.test(type) || /\.(xlsx|xls|csv)$/i.test(file.name || "");
  if (!isImage && !isSheet) return NextResponse.json({ error: "ፎቶ ወይም Excel ብቻ · Photos or Excel only." }, { status: 415 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "ፋይሉ በጣም ትልቅ ነው (እስከ 8MB) · File too large (8 MB max)." }, { status: 413 });

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const stored = await putFile(buffer, type, {
      kind: flow === "pp_bag_damage" ? PP_BAG_PHOTO_KIND : "submitor",
      filename: `submitor/${user.id}/${randomUUID()}${isSheet ? `-${(file.name || "sheet").slice(-60)}` : ""}`,
    });
    return NextResponse.json({ id: stored.id, kind: isImage ? "image" : "sheet" });
  } catch (e) {
    await logError({ source: "data-submitor", kind: "upload_failed", message: e instanceof Error ? e.message : String(e), actor: user.fullName }).catch(() => {});
    return NextResponse.json({ error: "⚠️ ፋይሉን መጫን አልተቻለም። · Upload failed, try again." }, { status: 500 });
  }
}
