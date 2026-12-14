"use client";

import { useState } from "react";
import { EXPORT_DATASETS, type ExportDatasetKey } from "@/lib/export-keys";
import { rangeWindow, type RangeKey } from "@/lib/ranges";

/** A day in EAT as "YYYY-MM-DD". */
const eatDay = (d: Date) => new Date(d.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);

const shift = (day: string, days: number) => eatDay(new Date(new Date(`${day}T12:00:00+03:00`).getTime() + days * 86_400_000));

/** The From / To of a quick pick, ending today (EAT). */
function quick(kind: "today" | "week" | "month" | "lastMonth"): { from: string; to: string } {
  const today = eatDay(new Date());
  if (kind === "today") return { from: today, to: today };
  if (kind === "week") return { from: shift(today, -6), to: today };
  const [y, m] = today.split("-").map(Number);
  if (kind === "month") return { from: `${today.slice(0, 7)}-01`, to: today };
  const first = new Date(Date.UTC(y, m - 2, 1));
  const last = new Date(Date.UTC(y, m - 1, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}

/**
 * ⬇ Excel: the section's records for the days picked, as a spreadsheet.
 *
 * Opens on the range the section is showing (`range`), or this month.
 *
 * The file is fetched and saved from here, never by following a link: in the
 * installed app on a phone, following the link left the app for a download
 * window that then closed itself ("it closes by itself", 14 Dec 2026), and a
 * server error replaced the page with raw text. Now the page stays, a slow
 * export says it is preparing, and an error is shown in the box. On a phone
 * the box is a sheet fixed to the bottom of the screen, so the date pickers
 * cannot push it away.
 */
export default function ExcelExport({
  dataset,
  range,
  className = "",
}: {
  dataset: ExportDatasetKey;
  range?: RangeKey;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const start = () => {
    if (open) return setOpen(false);
    if (range) {
      const w = rangeWindow(range);
      setFrom(eatDay(w.start));
      setTo(eatDay(new Date(Math.min(w.end.getTime(), Date.now() + 86_400_000) - 1)));
    } else {
      const q = quick("month");
      setFrom(q.from);
      setTo(q.to);
    }
    setOpen(true);
  };

  const valid = Boolean(from && to && from <= to);
  const href = `/api/export/xlsx?dataset=${dataset}&from=${from}&to=${to}`;

  const download = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(href, { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `The export failed (HTTP ${res.status}).`);
      }
      const blob = await res.blob();
      const name =
        /filename="([^"]+)"/.exec(res.headers.get("content-disposition") || "")?.[1] ||
        `mintech-${dataset}-${from}_to_${to}.xlsx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setOpen(false);
    } catch (e) {
      setError(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "No internet connection."
          : e instanceof Error
            ? e.message
            : String(e)
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`relative inline-block ${className}`}>
      <button
        onClick={start}
        aria-expanded={open}
        title={`Download ${EXPORT_DATASETS[dataset]} as Excel`}
        className="whitespace-nowrap rounded-full bg-green-50 px-3 py-1 text-[11px] font-bold text-green-800 ring-1 ring-green-200 transition hover:bg-green-100"
      >
        ⬇ Excel
      </button>
      {open && (
        <div className="fixed inset-x-0 bottom-0 z-[70] rounded-t-2xl border border-clay-100 bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-left shadow-[0_-8px_30px_rgba(62,22,13,0.18)] sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:mt-1 sm:w-[17rem] sm:rounded-xl sm:p-3 sm:shadow-lg">
          <p className="text-xs font-bold text-stone-800">{EXPORT_DATASETS[dataset]} to Excel</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {([
              ["today", "Today"],
              ["week", "Last 7 days"],
              ["month", "This month"],
              ["lastMonth", "Last month"],
            ] as const).map(([k, label]) => (
              <button
                key={k}
                onClick={() => {
                  const q = quick(k);
                  setFrom(q.from);
                  setTo(q.to);
                }}
                className="rounded-full bg-clay-50 px-2 py-0.5 text-[10px] font-bold text-clay-700 hover:bg-clay-100"
              >
                {label}
              </button>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="text-[11px] font-bold text-stone-500">
              From
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="mt-0.5 block w-full rounded-lg border border-clay-200 px-1.5 py-1 text-xs text-stone-800"
              />
            </label>
            <label className="text-[11px] font-bold text-stone-500">
              To
              <input
                type="date"
                value={to}
                min={from || undefined}
                onChange={(e) => setTo(e.target.value)}
                className="mt-0.5 block w-full rounded-lg border border-clay-200 px-1.5 py-1 text-xs text-stone-800"
              />
            </label>
          </div>
          {!valid && from && to && <p className="mt-1 text-[11px] text-red-700">From must be on or before To.</p>}
          {error && <p className="mt-2 rounded-lg bg-red-50 p-2 text-[11px] text-red-700">{error}</p>}
          <div className="mt-3 flex items-center justify-between gap-2">
            <button onClick={() => setOpen(false)} className="text-xs font-bold text-stone-400">
              Close
            </button>
            <button
              type="button"
              onClick={download}
              disabled={!valid || busy}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold text-white ${valid && !busy ? "bg-green-700" : "bg-stone-300"}`}
            >
              {busy ? "⏳ Preparing…" : "Download .xlsx"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
