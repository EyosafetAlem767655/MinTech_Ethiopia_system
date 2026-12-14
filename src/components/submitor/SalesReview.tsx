"use client";

import { useCallback, useEffect, useState } from "react";
import { api, fmtDay, todayEat } from "@/components/submitor/api";

/**
 * 📋 Sales data manager: opens on every sale still to review from the last 30
 * days (owner, 14 Dec 2026), newest sale date first; "By day" shows one day.
 * ✅ approve each, or ✏️ correct it in a form.
 */
interface Sale {
  id: string;
  day: string;
  customer: string;
  cash: number;
  credit: number;
  qty: number;
  products: Record<string, number>;
  bank: string | null;
  tin: string | null;
  reportedBy: string;
  reviewStatus: "approved" | "edited" | null;
  reviewedBy: string | null;
  receiptNo: string | null;
  submittedAt: string | null;
}

const money = (n: number) => Math.round(n).toLocaleString("en-US");

export default function SalesReview({ onBack }: { onBack: () => void }) {
  const [day, setDay] = useState(() => {
    const d = new Date(Date.now() + 3 * 3600_000 - 86_400_000);
    return d.toISOString().slice(0, 10);
  });
  const [mode, setMode] = useState<"pending" | "day">("pending");
  const [sales, setSales] = useState<Sale[]>([]);
  const [products, setProducts] = useState<{ code: string; label: string }[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const r = await api<{ sales: Sale[]; products: { code: string; label: string }[] }>(
        mode === "pending" ? "sales-review?pending=1" : `sales-review?day=${day}`
      );
      setSales(r.sales);
      setProducts(r.products);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [day, mode]);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (id: string, body: Record<string, unknown>) => {
    setBusy(id);
    setError("");
    try {
      const r = await api<{ sale: Sale }>("sales-review", { body: { id, ...body } });
      // Reviewed: off the to-review list; on a day list it stays, marked.
      setSales((s) => (mode === "pending" ? s.filter((x) => x.id !== id) : s.map((x) => (x.id === id ? r.sale : x))));
      setEditing(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const pending = sales.filter((s) => !s.reviewStatus).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="flex-1 font-display text-lg font-bold text-stone-900">📋 Sales data manager</h1>
        {mode === "day" && (
          <input type="date" value={day} max={todayEat()} onChange={(e) => setDay(e.target.value)} className="rounded-xl border border-stone-200 px-3 py-2 text-sm" />
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {([
          ["pending", "⏳ ያልተገመገሙ (30 ቀን) · To review"],
          ["day", "📅 በቀን · By day"],
        ] as const).map(([m, label]) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={`rounded-xl py-2.5 text-sm font-bold ${mode === m ? "bg-clay-800 text-white" : "border border-stone-200 text-stone-600"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="text-sm text-stone-500">
        {mode === "pending"
          ? `${sales.length} ያልተገመገመ ሽያጭ (ያለፉት 30 ቀናት) · ${sales.length} sales to review from the last 30 days, newest sale date first`
          : `${sales.length} ሽያጭ · ${pending} ያልተገመገመ · ${sales.length} sales, ${pending} to review`}
      </p>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {sales.map((s) => (
        <div key={s.id} className={`card p-4 ${s.reviewStatus ? "opacity-80" : ""}`}>
          {editing === s.id ? (
            <EditSale sale={s} products={products} busy={busy === s.id} onCancel={() => setEditing(null)} onSave={(sale) => act(s.id, { action: "edit", sale })} />
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-stone-900">{s.customer}</p>
                  <p className="text-xs text-stone-600">
                    📅 Sale date <b>{fmtDay(s.day)}</b> · № {s.receiptNo || "—"}
                  </p>
                  <p className="text-xs text-stone-500">
                    TIN {s.tin || "—"} · {s.reportedBy}
                    {s.submittedAt ? ` · submitted ${new Date(s.submittedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}
                  </p>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${s.reviewStatus === "approved" ? "bg-green-100 text-green-800" : s.reviewStatus === "edited" ? "bg-blue-100 text-blue-800" : "bg-amber-100 text-amber-800"}`}>
                  {s.reviewStatus === "approved" ? "✅ Approved" : s.reviewStatus === "edited" ? "✏️ Edited" : "⏳ To review"}
                </span>
              </div>
              <p className="mt-2 text-sm text-stone-700">
                💵 {money(s.cash)} · 🧾 {money(s.credit)} ETB · {s.qty} t · {s.bank || (s.credit > 0 && !s.cash ? "Receivable" : "—")}
              </p>
              <p className="mt-1 text-xs text-stone-500">
                {Object.entries(s.products).filter(([, v]) => v).map(([k, v]) => `${products.find((p) => p.code === k)?.label || k} ${v}`).join(" · ")}
              </p>
              <div className="mt-3 flex gap-2">
                <button disabled={busy === s.id} onClick={() => act(s.id, { action: "approve" })} className="flex-1 rounded-xl bg-green-700 py-2.5 text-sm font-bold text-white disabled:opacity-50">
                  ✅ ትክክል · Approve
                </button>
                <button onClick={() => setEditing(s.id)} className="flex-1 rounded-xl border border-clay-200 py-2.5 text-sm font-bold text-clay-800">
                  ✏️ አስተካክል · Edit
                </button>
              </div>
            </>
          )}
        </div>
      ))}
      {sales.length === 0 && !error && (
        <p className="card p-5 text-center text-sm text-stone-500">
          {mode === "pending" ? "✅ ያለፉት 30 ቀናት ሽያጮች በሙሉ ተገምግመዋል · Every sale of the last 30 days is reviewed" : "በዚህ ቀን ሽያጭ የለም · No sales on this day"}
        </p>
      )}
      <button onClick={onBack} className="text-sm font-bold text-stone-500">← ተመለስ · Back</button>
    </div>
  );
}

function EditSale({ sale, products, busy, onCancel, onSave }: {
  sale: Sale;
  products: { code: string; label: string }[];
  busy: boolean;
  onCancel: () => void;
  onSave: (s: Record<string, unknown>) => void;
}) {
  const [customer, setCustomer] = useState(sale.customer);
  const [receiptNo, setReceiptNo] = useState(sale.receiptNo || "");
  const [cash, setCash] = useState(String(sale.cash));
  const [credit, setCredit] = useState(String(sale.credit));
  const [tin, setTin] = useState(sale.tin || "");
  const [prods, setProds] = useState<Record<string, string>>(Object.fromEntries(products.map((p) => [p.code, sale.products[p.code] ? String(sale.products[p.code]) : ""])));
  const cls = "w-full rounded-lg border border-stone-200 px-2 py-2 text-sm";
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        <label className="col-span-2 block text-[10px] font-bold uppercase text-stone-400">Customer<input className={cls} value={customer} onChange={(e) => setCustomer(e.target.value)} /></label>
        <label className="block text-[10px] font-bold uppercase text-stone-400">Receipt No<input className={cls} value={receiptNo} onChange={(e) => setReceiptNo(e.target.value)} /></label>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <label className="text-[10px] font-bold uppercase text-stone-400">Cash (invoice)<input className={cls} inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} /></label>
        <label className="text-[10px] font-bold uppercase text-stone-400">Credit<input className={cls} inputMode="decimal" value={credit} onChange={(e) => setCredit(e.target.value)} /></label>
        <label className="text-[10px] font-bold uppercase text-stone-400">TIN<input className={cls} value={tin} onChange={(e) => setTin(e.target.value)} placeholder="-" /></label>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {products.map((p) => (
          <label key={p.code} className="text-[10px] font-bold uppercase text-stone-400">
            {p.label}
            <input className={cls} inputMode="decimal" value={prods[p.code] || ""} onChange={(e) => setProds((x) => ({ ...x, [p.code]: e.target.value }))} />
          </label>
        ))}
      </div>
      <div className="flex gap-2 pt-1">
        <button onClick={onCancel} className="rounded-xl border border-stone-200 px-4 py-2 text-sm font-bold text-stone-600">✕</button>
        <button disabled={busy} onClick={() => onSave({ customer, receiptNo, cash, credit, tin, products: prods })} className="flex-1 rounded-xl bg-clay-800 py-2 text-sm font-bold text-white disabled:opacity-50">
          {busy ? "⏳" : "💾 አስቀምጥ · Save"}
        </button>
      </div>
    </div>
  );
}
