import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import sql, { first } from "@/lib/sql";
import { attemptLogin, logActivity } from "@/lib/bot-auth";
import { resolveCapabilities, isReceiverOnly, type Capability } from "@/lib/positions";

/**
 * Login for the web Data Submitter (/data_submitor).
 *
 * The same people and passwords as the Telegram bot (`telegram_users`), checked
 * by the bot's own `attemptLogin`, with its 5-tries / 15-minute account lock.
 * `bindSession` is deliberately NOT called: that would move the person's bot
 * session to this device and log them out of Telegram.
 *
 * The device is shared, so a session lives only while someone is using it:
 * every request slides `last_seen_at`, and one more than IDLE_SECONDS after the
 * last activity is refused. The cookie only names the session; the server
 * decides whether it is still alive. It never opens the dashboard: that is a
 * different cookie (`mt_auth`) with a different key.
 */

export const SUBMITOR_COOKIE = "mt_sub";
/** Logged out after this long without activity (owner: 2 minutes). */
export const IDLE_SECONDS = 120;
/** Failed logins from one address before it is made to wait. */
const MAX_IP_FAILURES = 20;
const IP_WINDOW_MINUTES = 15;
/** A half-filled report waits this long for its owner to log back in. */
export const DRAFT_KEEP_HOURS = 24;

const SIGN_VERSION = "sub-v1";

function sign(sid: string): string {
  const secret = process.env.ADMIN_PASSWORD || process.env.SUPABASE_SECRET_KEY || "";
  return createHmac("sha256", `mintech-${SIGN_VERSION}:${secret}`).update(sid).digest("hex");
}

export function cookieValue(sid: string): string {
  return `${sid}.${sign(sid)}`;
}

function readCookie(raw: string | undefined): string | null {
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot <= 0) return null;
  const sid = raw.slice(0, dot);
  const mac = raw.slice(dot + 1);
  const want = sign(sid);
  if (mac.length !== want.length) return null;
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  return /^[0-9a-f-]{36}$/i.test(sid) ? sid : null;
}

export function clientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

export interface SubmitorUser {
  id: string;
  fullName: string;
  positions: string[];
  capabilities: string[] | null;
  sessionId: string;
}

/** The capabilities this person can file, exactly as the bot's menu gives them. */
export function submitorCapabilities(user: { positions: string[]; capabilities: string[] | null }): Capability[] {
  if (isReceiverOnly(user.positions, user.capabilities)) return [];
  return resolveCapabilities(user.positions || [], user.capabilities || []);
}

export function canUse(user: { positions: string[]; capabilities: string[] | null }, key: string): boolean {
  return submitorCapabilities(user).some((c) => c.key === key);
}

export type LoginOutcome =
  | { ok: true; user: SubmitorUser; cookie: string }
  | { ok: false; status: number; error: string };

/** Name + password → a new web session. */
export async function submitorLogin(name: string, password: string, req: NextRequest): Promise<LoginOutcome> {
  const ip = clientIp(req);
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from submitor_login_attempts
     where ip = ${ip} and at > now() - make_interval(mins => ${IP_WINDOW_MINUTES})
  `;
  if (n >= MAX_IP_FAILURES) {
    return {
      ok: false,
      status: 429,
      error: `ከዚህ መሣሪያ ብዙ የተሳሳቱ ሙከራዎች ተደርገዋል። ${IP_WINDOW_MINUTES} ደቂቃ ቆይተው ይሞክሩ።\nToo many failed attempts from this device. Try again in ${IP_WINDOW_MINUTES} minutes.`,
    };
  }

  const result = await attemptLogin(name, password);
  if (!result.ok) {
    await sql`insert into submitor_login_attempts (ip) values (${ip})`.catch(() => {});
    await logActivity({ chatId: "web", actor: name.slice(0, 80), action: result.reason === "locked" ? "login_locked" : "login_failed", detail: "data_submitor", ok: false });
    const error =
      result.reason === "locked"
        ? `🔒 ብዙ የተሳሳቱ ሙከራዎች። ከ${result.retryAfterMinutes ?? 15} ደቂቃ በኋላ ይሞክሩ።\nToo many wrong passwords. Try again in ${result.retryAfterMinutes ?? 15} minutes.`
        : result.reason === "inactive"
          ? "⛔ ይህ መለያ አገልግሎት ላይ አይደለም። አስተዳዳሪውን ያነጋግሩ።\nThis account is not active. Contact the administrator."
          : "❌ ስም ወይም የይለፍ ቃል ትክክል አይደለም።\nWrong name or password.";
    return { ok: false, status: result.reason === "locked" ? 423 : 401, error };
  }

  const u = result.user;
  // Archiving should also deactivate, but the bot's check reads `active` only.
  const archived = first(await sql<{ archived: boolean }[]>`
    select (archived_at is not null) as archived from telegram_users where id = ${u.id}
  `.catch(() => []));
  if (archived?.archived) {
    return { ok: false, status: 403, error: "⛔ ይህ መለያ ተዘግቷል።\nThis account has been closed." };
  }

  const sid = randomUUID();
  await sql`
    insert into submitor_sessions (id, user_id, session_epoch, ip, user_agent)
    values (${sid}, ${u.id}, ${u.session_epoch}, ${ip}, ${(req.headers.get("user-agent") || "").slice(0, 300)})
  `;
  await logActivity({
    chatId: "web",
    actor: u.full_name,
    userId: u.id,
    positions: u.positions,
    audience: "internal",
    action: "login_success",
    detail: "data_submitor",
  });
  return {
    ok: true,
    cookie: cookieValue(sid),
    user: { id: u.id, fullName: u.full_name, positions: u.positions, capabilities: u.capabilities, sessionId: sid },
  };
}

export type SessionCheck =
  | { ok: true; user: SubmitorUser }
  | { ok: false; reason: "none" | "expired" | "revoked" };

/**
 * The person behind this request, if their session is still alive. Slides the
 * idle clock forward unless `touch` is false.
 */
export async function submitorSession(req: NextRequest, touch = true): Promise<SessionCheck> {
  const sid = readCookie(req.cookies.get(SUBMITOR_COOKIE)?.value);
  if (!sid) return { ok: false, reason: "none" };
  const row = first(await sql<{
    user_id: string;
    session_epoch: number;
    ended_at: Date | null;
    idle: number;
    full_name: string;
    positions: string[];
    capabilities: string[] | null;
    active: boolean;
    archived: boolean;
    user_epoch: number;
  }[]>`
    select s.user_id, s.session_epoch, s.ended_at,
           extract(epoch from now() - s.last_seen_at)::float as idle,
           u.full_name, u.positions, u.capabilities, u.active,
           (u.archived_at is not null) as archived, u.session_epoch as user_epoch
      from submitor_sessions s join telegram_users u on u.id = s.user_id
     where s.id = ${sid}
  `);
  if (!row || row.ended_at) return { ok: false, reason: "none" };
  if (!row.active || row.archived || row.user_epoch !== row.session_epoch) {
    await endSession(sid, "revoked");
    return { ok: false, reason: "revoked" };
  }
  if (row.idle > IDLE_SECONDS) {
    await endSession(sid, "idle");
    return { ok: false, reason: "expired" };
  }
  if (touch) await sql`update submitor_sessions set last_seen_at = now() where id = ${sid}`;
  return {
    ok: true,
    user: {
      id: row.user_id,
      fullName: row.full_name,
      positions: row.positions || [],
      capabilities: row.capabilities,
      sessionId: sid,
    },
  };
}

export async function endSession(sid: string, reason: string): Promise<void> {
  await sql`update submitor_sessions set ended_at = now(), ended_reason = ${reason} where id = ${sid} and ended_at is null`.catch(() => {});
}

/** The cookie on a response: httpOnly, strict, and short-lived like the session. */
export function setSubmitorCookie(res: NextResponse, value: string | null): void {
  res.cookies.set(SUBMITOR_COOKIE, value ?? "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    // The server is the clock; this just keeps a dead cookie from lingering.
    maxAge: value ? 60 * 60 * 12 : 0,
  });
}

/* ─────────────────────────────── Drafts ──────────────────────────────────── */

export async function loadDraft(userId: string): Promise<{ kind: string; state: Record<string, unknown>; updatedAt: Date } | null> {
  const row = first(await sql<{ kind: string; state: Record<string, unknown>; updated_at: Date }[]>`
    select kind, state, updated_at from submitor_drafts
     where user_id = ${userId} and updated_at > now() - make_interval(hours => ${DRAFT_KEEP_HOURS})
  `.catch(() => []));
  return row ? { kind: row.kind, state: row.state, updatedAt: row.updated_at } : null;
}

export async function saveDraft(userId: string, kind: string, state: Record<string, unknown>): Promise<void> {
  await sql`
    insert into submitor_drafts (user_id, kind, state, updated_at)
    values (${userId}, ${kind}, ${sql.json(state as never)}, now())
    on conflict (user_id) do update set kind = excluded.kind, state = excluded.state, updated_at = now()
  `;
}

export async function dropDraft(userId: string): Promise<void> {
  await sql`delete from submitor_drafts where user_id = ${userId}`.catch(() => {});
}
