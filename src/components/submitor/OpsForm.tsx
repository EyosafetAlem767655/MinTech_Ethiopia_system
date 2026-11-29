"use client";

import { useEffect, useState } from "react";
import { api, todayEat } from "@/components/submitor/api";
import type { Cap } from "@/components/submitor/SubmitorApp";
import { focusNextOnEnter } from "@/components/submitor/api";

/** 📋 The daily ops report as a table: per product Delivered / Received / Stock, then the PP bag count per company. */
const SECTIONS = [
  { key: "delivered", label: "Delivered · የወጣ" },
  { key: "received", label: "Received · የገባ" },
  { key: "stock", label: "Stock · ያለ" },
] as const;

export default function OpsForm({ cap, online, onCancel, onDone }: { cap: Cap; online: boolean; onCancel: () => void; onDone: (t: string, n: string[]) => void }) {
  const [meta, setMeta] = useState<{ products: { code: string; label: string }[]; bags: { size: string; colour: string; label: string }[] } | null>(null);
  const [date, setDate] = useState(todayEat());
  const [vals, setVals] = useState<Record<string, Record<string, string>>>({ delivered: {}, received: {}, stock: {} });
  const [bags, setBags] = useState<Record<string, Record<string, string>>>({ kg25: {}, kg40: {} });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<typeof meta>("ops").then(setMeta).catch((e) => setError(String(e?.message || e)));
  }, []);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await api<{ title: string; notes: string[] }>("ops", { body: { date, ...vals, bags } });
      onDone(r.title, r.notes);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const cell = "w-full min-w-[4.5rem] rounded-lg border border-stone-200 px-2 py-2 text-right text-base tabular-nums outline-none focus:border-clay-500";

  return (
    <div className="space-y-4 pb-20">
      <h1 className="font-display text-lg font-bold text-stone-900">{cap.button}</h1>
      <div className="card p-4">
        <p className="text-[10px] font-bold uppercase tracking-widest text-stone-400">ቀን · Date</p>
        <input type="date" value={date} max={todayEat()} onChange={(e) => setDate(e.target.value)} className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-3 text-base" />
      </div>
      {meta && (
        <div className="card overflow-x-auto p-4">
          <table className="w-full border-separate border-spacing-1 text-sm">
            <thead>
              <tr>
                <th></th>
                {SECTIONS.map((s) => <th key={s.key} className="text-right text-[11px] font-bold text-clay-800">{s.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {meta.products.map((p) => (
                <tr key={p.code}>
                  <td className="whitespace-nowrap pr-2 text-stone-700">{p.label}</td>
                  {SECTIONS.map((s) => (
                    <td key={s.key}>
                      <input className={cell} inputMode="decimal" value={vals[s.key][p.code] || ""} data-nav onKeyDown={focusNextOnEnter}
                        onChange={(e) => setVals((v) => ({ ...v, [s.key]: { ...v[s.key], [p.code]: e.target.value } }))} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-4 text-xs font-bold uppercase tracking-widest text-clay-800">PP ከረጢት ቆጠራ · PP bag count</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {meta.bags.map((b) => (
              <label key={`${b.size}:${b.colour}`} className="flex items-center gap-2 rounded-lg border border-stone-100 px-2 py-1">
                <span className="flex-1 text-sm text-stone-700">{b.label}</span>
                <input className={`${cell} max-w-[8rem]`} inputMode="numeric" value={bags[b.size]?.[b.colour] || ""} data-nav onKeyDown={focusNextOnEnter}
                  onChange={(e) => setBags((x) => ({ ...x, [b.size]: { ...(x[b.size] || {}), [b.colour]: e.target.value } }))} />
              </label>
            ))}
          </div>
        </div>
      )}
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button onClick={onCancel} className="rounded-xl border border-stone-200 px-4 py-3 text-sm font-bold text-stone-600">← ተመለስ</button>
        <button onClick={submit} disabled={busy || !online} className="flex-1 rounded-xl bg-green-700 py-3 text-sm font-bold text-white disabled:opacity-50">
          {busy ? "⏳ …" : "✅ አስገባ · Submit"}
        </button>
      </div>
    </div>
  );
}
