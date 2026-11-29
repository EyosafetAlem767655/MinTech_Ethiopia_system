"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/components/submitor/api";

/**
 * A voucher's items (GRV / SIV), picked from the store list the way the main
 * system files it (owner, 29 Nov 2026):
 *
 *   • a search box: type part of a name and the matching items show at once;
 *   • the departments (Mechanical, Electrical, Auxiliary) open into their
 *     groups (V.belt, Bearing, Stationery…), each item with an ➕;
 *   • an item that is not on the list is added as 🆕 new, under the group picked.
 *
 * Every line is decided here, so no AI matching is needed.
 */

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

interface CatItem { key: string; label: string; unit: string }
interface CatGroup { key: string; label: string; items: CatItem[] }
interface CatBlock { key: string; label: string; groups: CatGroup[] }

let catalogCache: { blocks: CatBlock[]; units: string[] } | null = null;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9ሀ-፿]+/g, " ").trim();

export default function ItemPicker({
  lines,
  issue,
  withCost,
  onChange,
}: {
  lines: Line[];
  issue: boolean;
  withCost: boolean;
  onChange: (lines: Line[], immediate?: boolean) => void;
}) {
  const [cat, setCat] = useState(catalogCache);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");

  useEffect(() => {
    if (catalogCache) return;
    api<{ blocks: CatBlock[]; units: string[] }>("items?catalog=1")
      .then((r) => {
        catalogCache = r;
        setCat(r);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const all = useMemo(() => (cat?.blocks || []).flatMap((b) => b.groups.flatMap((g) => g.items.map((it) => ({ ...it, group: g.label, block: b.label })))), [cat]);
  const groups = useMemo(() => (cat?.blocks || []).flatMap((b) => b.groups.filter((g) => g.key !== "added").map((g) => ({ key: g.key, label: `${b.label} · ${g.label}` }))), [cat]);

  const hits = useMemo(() => {
    const words = norm(q).split(" ").filter(Boolean);
    if (words.length === 0) return [];
    return all.filter((it) => words.every((w) => norm(it.label).includes(w))).slice(0, 12);
  }, [q, all]);

  const add = (it: CatItem) => {
    if (lines.some((l) => l.match === it.key)) return;
    onChange([...lines, { name: it.label, desc: "", qty: null, cost: null, match: it.key, matchLabel: it.label, how: "manual", unit: it.unit }], true);
    setQ("");
  };
  const addNew = () => {
    const name = q.trim();
    if (!name) return;
    onChange([...lines, { name, desc: "", qty: null, cost: null, match: null, how: "manual", unit: "pcs", group: "" }], true);
    setQ("");
  };
  const set = (i: number, patch: Partial<Line>, immediate = false) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)), immediate);
  const remove = (i: number) => onChange(lines.filter((_, j) => j !== i), true);
  const num = (v: string) => (v.trim() === "" ? null : Number(v.replace(/,/g, "")) || null);
  const cls = "w-full rounded-lg border border-stone-200 bg-white px-2 py-2 text-sm outline-none focus:border-clay-500 focus:ring-2 focus:ring-clay-100";

  return (
    <div className="space-y-3">
      {/* The voucher so far */}
      {lines.length > 0 && (
        <div className="space-y-2">
          <p className="text-[10px] font-bold uppercase tracking-widest text-stone-400">በዚህ ቫውቸር · On this voucher ({lines.length})</p>
          {lines.map((l, i) => (
            <div key={i} className={`rounded-xl border p-3 ${l.match ? "border-stone-200" : "border-amber-200 bg-amber-50/50"}`}>
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold text-stone-900">
                  {i + 1}. {l.match ? `✅ ${l.matchLabel || l.name}` : `🆕 ${l.name}`}
                </p>
                <button type="button" onClick={() => remove(i)} className="text-xs font-bold text-red-500">🗑</button>
              </div>
              {!l.match && (
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <select className={`${cls} col-span-2`} value={l.group || ""} onChange={(e) => set(i, { group: e.target.value }, true)}>
                    <option value="">— ክፍል ይምረጡ · pick its group —</option>
                    {groups.map((g) => (
                      <option key={g.key} value={g.key}>{g.label}</option>
                    ))}
                  </select>
                  <select className={cls} value={l.unit || "pcs"} onChange={(e) => set(i, { unit: e.target.value })}>
                    {(cat?.units || ["pcs"]).map((u) => <option key={u} value={u}>{u}</option>)}
                  </select>
                </div>
              )}
              <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                <input className={cls} inputMode="decimal" placeholder={`ብዛት · Qty${l.unit ? ` (${l.unit})` : ""}`} value={l.qty ?? ""} onChange={(e) => set(i, { qty: num(e.target.value) })} />
                {withCost ? (
                  <input className={cls} inputMode="decimal" placeholder="የነጠላ ዋጋ · Unit price" value={l.cost ?? ""} onChange={(e) => set(i, { cost: num(e.target.value) })} />
                ) : (
                  <input className={cls} placeholder="ማሽን/መኪና · Machine/car" value={l.machine || ""} onChange={(e) => set(i, { machine: e.target.value })} />
                )}
                <input className={`${cls} col-span-2`} placeholder={issue ? "መግለጫ · Description (optional)" : "Reference no. (optional)"} value={l.desc} onChange={(e) => set(i, { desc: e.target.value })} />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Search */}
      <div className="rounded-xl border border-clay-200 bg-clay-50/40 p-3">
        <input
          className={`${cls} text-base`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (hits[0]) add(hits[0]);
              else addNew();
            }
          }}
          placeholder="🔎 ዕቃውን ይፈልጉ · Search the store list (e.g. 6210, belt, pen)"
        />
        {q.trim() && (
          <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
            {hits.map((it) => (
              <button key={it.key} type="button" onClick={() => add(it)} className="flex w-full items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 text-left text-sm hover:bg-clay-50">
                <span>{it.label}</span>
                <span className="shrink-0 text-[10px] text-stone-400">{it.group}</span>
              </button>
            ))}
            <button type="button" onClick={addNew} className="w-full rounded-lg border border-dashed border-amber-300 bg-white px-3 py-2 text-left text-sm font-bold text-amber-800 hover:bg-amber-50">
              🆕 «{q.trim()}» እንደ አዲስ ዕቃ ጨምር · Add as a new item
            </button>
          </div>
        )}
      </div>

      {/* Browse by department → group */}
      {error && <p className="text-xs text-red-600">{error}</p>}
      {!cat && !error && <p className="text-xs text-stone-400">⏳ የመጋዘን ዝርዝር… · Loading the store list…</p>}
      <div className="space-y-2">
        {(cat?.blocks || []).map((b) => (
          <div key={b.key} className="rounded-xl border border-stone-200">
            <button type="button" onClick={() => setOpen((o) => ({ ...o, [b.key]: !o[b.key] }))} className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-bold text-stone-800">
              <span>{b.label}</span>
              <span className="text-stone-400">{open[b.key] ? "▾" : "▸"}</span>
            </button>
            {open[b.key] && (
              <div className="space-y-1 border-t border-stone-100 p-2">
                {b.groups.map((g) => {
                  const id = `${b.key}/${g.key}`;
                  return (
                    <div key={g.key} className="rounded-lg bg-stone-50">
                      <button type="button" onClick={() => setOpen((o) => ({ ...o, [id]: !o[id] }))} className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-semibold text-clay-900">
                        <span>{g.label} <span className="text-xs font-normal text-stone-400">({g.items.length})</span></span>
                        <span className="text-stone-400">{open[id] ? "▾" : "▸"}</span>
                      </button>
                      {open[id] && (
                        <div className="grid gap-1 p-2 sm:grid-cols-2">
                          {g.items.map((it) => {
                            const on = lines.some((l) => l.match === it.key);
                            return (
                              <button
                                key={it.key}
                                type="button"
                                onClick={() => add(it)}
                                disabled={on}
                                className={`flex items-center justify-between rounded-lg px-3 py-2 text-left text-sm ${on ? "bg-green-50 text-green-800" : "bg-white hover:bg-clay-50"}`}
                              >
                                <span>{it.label}</span>
                                <span className="text-xs font-bold">{on ? "✓" : "➕"}</span>
                              </button>
                            );
                          })}
                          {g.items.length === 0 && <p className="px-2 text-xs text-stone-400">—</p>}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
