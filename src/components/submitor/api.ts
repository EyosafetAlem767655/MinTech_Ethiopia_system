"use client";

/**
 * Calls to /api/submit/*. A 401 that says `loggedOut` means the server ended
 * the session (2 minutes idle, revoked, or never logged in): every caller is
 * sent back to the login screen through `onLoggedOut`.
 */

let loggedOutHandler: ((message?: string) => void) | null = null;
let busyCount = 0;
let lastActivityTouch: (() => void) | null = null;

export function setLoggedOutHandler(fn: ((message?: string) => void) | null) {
  loggedOutHandler = fn;
}
export function setActivityToucher(fn: (() => void) | null) {
  lastActivityTouch = fn;
}
/** A request in flight counts as activity: a slow AI read must not log anyone out. */
export const requestsInFlight = () => busyCount;

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function api<T = Record<string, unknown>>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  busyCount++;
  try {
    const res = await fetch(`/api/submit/${path}`, {
      method: init.method || (init.body || init.form ? "POST" : "GET"),
      headers: init.form ? undefined : { "Content-Type": "application/json" },
      body: init.form ? init.form : init.body !== undefined ? JSON.stringify(init.body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 401 && body.loggedOut) {
      loggedOutHandler?.(String(body.error || ""));
      throw new ApiError(String(body.error || "Logged out"), 401, body);
    }
    if (!res.ok) throw new ApiError(String(body.error || `Error ${res.status}`), res.status, body);
    return body as T;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(
      typeof navigator !== "undefined" && !navigator.onLine
        ? "📡 ኢንተርኔት የለም። · No internet connection."
        : "⚠️ ሰርቨሩን ማግኘት አልተቻለም። · Could not reach the server.",
      0,
      {}
    );
  } finally {
    busyCount--;
    lastActivityTouch?.();
  }
}

/** Today in Addis Ababa, YYYY-MM-DD. */
export function todayEat(): string {
  return new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
}
export function thisMonthEat(): string {
  return todayEat().slice(0, 7);
}

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** A photo made small enough to upload quickly (longest side ~1600 px, JPEG). */
export async function compressImage(file: File, maxSide = 1600): Promise<Blob> {
  if (!/^image\//.test(file.type) || /heic|heif/i.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.82));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export async function uploadFile(file: File, flow: string): Promise<string> {
  const blob = /^image\//.test(file.type) ? await compressImage(file) : file;
  const form = new FormData();
  form.append("file", blob, blob === file ? file.name : "photo.jpg");
  form.append("flow", flow);
  const r = await api<{ id: string }>("upload", { form });
  return r.id;
}

/** Enter moves to the next box, like a spreadsheet. */
export function focusNextOnEnter(e: import("react").KeyboardEvent<HTMLInputElement>) {
  if (e.key !== "Enter") return;
  e.preventDefault();
  const all = Array.from(document.querySelectorAll<HTMLInputElement>("[data-nav]"));
  const at = all.indexOf(e.currentTarget);
  const next = all[at + 1];
  if (next) {
    next.focus();
    next.select?.();
  } else e.currentTarget.blur();
}

/** "20 Nov 2026" from "2026-11-20". */
export function fmtDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return isNaN(d.getTime()) ? day : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
