"use client";

import { useState } from "react";
import { api } from "@/components/submitor/api";

export interface Line {
  name: string;
  desc: string;
  qty: number | null;
  cost: number | null;
  machine?: string;
  match?: string | null;
  matchLabel?: string;
  how?: string;
  unit?: string;
  group?: string;
}

/**
 * A voucher's items as rows (GRV: name · reference · qty · unit price; SIV:
 * name · description · qty · machine). "Match" runs the bot's own matcher to
 * the store list; each match can be changed by searching, or made a new item.
 */
export default function LinesField({
  lines,
  issue,
  withCost,
  busy,
  onChange,
  onMatch,
}: {
  lines: Line[];
  issue: boolean;
  withCost: boolean;
  busy: boolean;
  onChange: (lines: Line[], immediate?: boolean) => void;
  onMatch: () => void;
}) {
  const rows = lines.length ? lines : [{ name: "", desc: "", qty: null, cost: null }];
  const set = (i: number, patch: Partial<Line>, resetMatch = false) => {
    const next = rows.map((l, j) =>
      j === i ? { ...l, ...patch, ...(resetMatch ? { match: null, matchLabel: undefined, how: "pending" } : {}) } : l
    );
    onChange(next);
  };
  const pending = rows.some((l) => l.name.trim() && (l.how === "pending" || !l.how));
  const cls = "w-full rounded-lg border border-stone-200 bg-white px-2 py-2 text-sm outline-none focus:border-clay-500 focus:ring-2 focus:ring-clay-100";

  return (
    <div className="space-y-3">
      {rows.map((l, i) => (
        <div key={i} className="rounded-xl border border-stone-200 p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-stone-400">#{i + 1}</span>
            <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i), true)} className="text-xs font-bold text-red-500">
              🗑 አጥፋ
            </button>
          </div>
          <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <input className={`${cls} col-span-2`} placeholder="ስም · Name" value={l.name} onChange={(e) => set(i, { name: e.target.value }, true)} />
            <input
              className={`${cls} col-span-2`}
              placeholder={issue ? "መግለጫ · Description" : "Reference no."}
              value={l.desc}
              onChange={(e) => set(i, { desc: e.target.value }, true)}
            />
            <input
              className={cls}
              inputMode="decimal"
              placeholder="ብዛት · Qty"
              value={l.qty ?? ""}
              onChange={(e) => set(i, { qty: e.target.value === "" ? null : Number(e.target.value.replace(/,/g, "")) || null })}
            />
            {withCost ? (
              <input
                className={cls}
                inputMode="decimal"
                placeholder="የነጠላ ዋጋ · Unit price"
                value={l.cost ?? ""}
                onChange={(e) => set(i, { cost: e.target.value === "" ? null : Number(e.target.value.replace(/,/g, "")) || null })}
              />
            ) : (
              <input className={`${cls} sm:col-span-2`} placeholder="ማሽን/መኪና · Machine/car" value={l.machine || ""} onChange={(e) => set(i, { machine: e.target.value })} />
            )}
          </div>
          {l.name.trim() && l.how && l.how !== "pending" && (
            <MatchChip line={l} onPick={(key, label) => set(i, key ? { match: key, matchLabel: label, how: "manual" } : { match: null, matchLabel: undefined, how: "manual" })} />
          )}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onChange([...rows, { name: "", desc: "", qty: null, cost: null }])}
          className="rounded-xl border border-clay-200 px-4 py-2 text-sm font-bold text-clay-800"
        >
          ➕ ሌላ ዕቃ · Add item
        </button>
        <button
          type="button"
          onClick={onMatch}
          disabled={busy || !rows.some((l) => l.name.trim() && Number(l.qty) > 0)}
          className={`rounded-xl px-4 py-2 text-sm font-bold text-white disabled:opacity-40 ${pending ? "bg-clay-800" : "bg-stone-500"}`}
        >
          {busy ? "⏳ እያገናኘሁ… · Matching…" : "🔎 ከመጋዘን ዝርዝር ጋር አገናኝ · Match to store list"}
        </button>
      </div>
    </div>
  );
}

function MatchChip({ line, onPick }: { line: Line; onPick: (key: string | null, label?: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState(line.name);
  const [items, setItems] = useState<{ key: string; label: string }[]>([]);
  const search = async (text: string) => {
    setQ(text);
    if (text.trim().length < 2) return setItems([]);
    const r = await api<{ items: { key: string; label: string }[] }>(`items?q=${encodeURIComponent(text)}`).catch(() => ({ items: [] }));
    setItems(r.items);
  };
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          if (!open) search(q);
        }}
        className={`w-full rounded-lg px-3 py-2 text-left text-xs font-semibold ${line.match ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800"}`}
      >
        {line.match ? `✅ ${line.matchLabel || line.match}` : "🆕 አዲስ ዕቃ ይሆናል · Will be a new store item"} <span className="float-right underline">ቀይር · change</span>
      </button>
      {open && (
        <div className="mt-1 rounded-lg border border-stone-200 bg-white p-2">
          <input className="w-full rounded-md border border-stone-200 px-2 py-1.5 text-sm" value={q} onChange={(e) => search(e.target.value)} placeholder="ፈልግ · Search the store list" />
          <div className="mt-1 max-h-48 overflow-y-auto">
            {items.map((it) => (
              <button key={it.key} type="button" onClick={() => { onPick(it.key, it.label); setOpen(false); }} className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-clay-50">
                {it.label}
              </button>
            ))}
            <button type="button" onClick={() => { onPick(null); setOpen(false); }} className="block w-full rounded px-2 py-1.5 text-left text-sm font-bold text-amber-700 hover:bg-amber-50">
              🆕 አዲስ ዕቃ · New item
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
