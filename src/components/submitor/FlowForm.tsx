"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, fmtDay, focusNextOnEnter, newId, thisMonthEat, todayEat, uploadFile } from "@/components/submitor/api";
import type { Cap } from "@/components/submitor/SubmitorApp";
import TableField from "@/components/submitor/TableField";
import ItemPicker, { type Line } from "@/components/submitor/ItemPicker";
import HoursField from "@/components/submitor/HoursField";

/**
 * Any of the bot's guided reports, as one form.
 *
 * The server describes the form (src/lib/flow-web.ts) from the bot's own step
 * definitions, so a question shows here exactly when the bot would ask it. The
 * page sends what has been typed — after a pause, or at once for a choice that
 * opens other questions — and the unfinished report is kept on the server.
 */

interface Choice { label: string; value: string }
interface TableRow { id: string; label: string; value: string; numeric: boolean }
interface Field {
  id: string;
  type: string;
  label: string;
  prompt: string;
  value?: string | number;
  choices?: Choice[];
  columns?: number;
  maxTicks?: number;
  optional?: boolean;
  freeText?: boolean;
  table?: { sections: { title: string; rows: TableRow[] }[] };
  lines?: { issue: boolean; withCost: boolean };
  hours?: { kinds: { key: string; label: string }[]; lines: number[] };
  error?: string;
}
interface Input {
  kind: string;
  answers: Record<string, string | number>;
  tables: Record<string, Record<string, string>>;
  lines: Line[];
  photos: Record<string, string[]>;
}
interface Described {
  kind: string;
  title: string;
  fields: Field[];
  missing: string[];
  errors: Record<string, string>;
  input: Input;
  lines?: Line[];
  note?: string;
  check?: { checked: boolean; plausible: boolean; confidence: number; observations: string };
  refused?: string;
  recent?: { day: string; receiptNo: string | null; customer: string; total: number; submittedAt: string | null; reportedBy?: string }[];
}

export default function FlowForm({
  cap,
  resume,
  online,
  onCancel,
  onDone,
}: {
  cap?: Cap;
  resume?: boolean;
  online: boolean;
  onCancel: () => void;
  onDone: (title: string, notes: string[]) => void;
}) {
  const [title, setTitle] = useState(cap?.button || "");
  const [fields, setFields] = useState<Field[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [showMissing, setShowMissing] = useState(false);
  const [input, setInput] = useState<Input | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refused, setRefused] = useState("");
  const [busy, setBusy] = useState<string>("");
  const [preview, setPreview] = useState<string | null>(null);
  const [submissionId, setSubmissionId] = useState("");
  const [check, setCheck] = useState<Described["check"] | null>(null);
  const [recent, setRecent] = useState<Described["recent"]>(undefined);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const inputRef = useRef<Input | null>(null);
  const seq = useRef(0);
  const timer = useRef<number | null>(null);

  const apply = useCallback((r: Described, takeInput = false) => {
    setTitle(r.title || title);
    setFields(r.fields || []);
    setMissing(r.missing || []);
    if (takeInput && r.input) {
      const next = { kind: r.input.kind, answers: r.input.answers || {}, tables: r.input.tables || {}, lines: r.lines || r.input.lines || [], photos: r.input.photos || {} };
      inputRef.current = next;
      setInput(next);
    }
  }, [title]);

  const describe = useCallback(async (opts: { takeInput?: boolean; action?: string } = {}) => {
    const current = inputRef.current;
    if (!current) return null;
    const my = ++seq.current;
    try {
      const r = await api<Described>("flow", { body: { action: opts.action || "describe", input: current } });
      if (my !== seq.current && !opts.action) return r;
      apply(r, opts.takeInput || Boolean(opts.action));
      setError("");
      return r;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [apply]);

  // Open the report: a new one from the menu, or the one left unfinished.
  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const r = await api<Described>("flow", { body: resume ? { action: "resume" } : { action: "start", cap: cap?.key } });
        if (dead) return;
        if (r.refused) {
          setRefused(r.refused);
          return;
        }
        apply(r, true);
        setRecent(r.recent);
        // Dates default to today, months to this month, as the bot's calendar opens.
        const fill: Record<string, string> = {};
        for (const f of r.fields || []) {
          // The sale's own day is always picked (owner, 14 Dec 2026): never the filing day by default.
          if (f.type === "date" && !r.input.answers?.[f.id] && r.kind !== "sales_invoice") fill[f.id] = todayEat();
          if (f.type === "month" && !r.input.answers?.[f.id]) fill[f.id] = thisMonthEat();
        }
        if (Object.keys(fill).length && inputRef.current) {
          inputRef.current = { ...inputRef.current, answers: { ...inputRef.current.answers, ...fill } };
          setInput(inputRef.current);
          describe();
        }
      } catch (e) {
        if (!dead) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (mutate: (i: Input) => Input, immediate = false) => {
    if (!inputRef.current) return;
    inputRef.current = mutate(inputRef.current);
    setInput(inputRef.current);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => describe(), immediate ? 0 : 650);
  };

  const setAnswer = (id: string, value: string | number, immediate = false) =>
    update((i) => ({ ...i, answers: { ...i.answers, [id]: value } }), immediate);

  const addPhoto = async (field: Field, file: File) => {
    if (!inputRef.current) return;
    setBusy(`photo:${field.id}`);
    try {
      const id = await uploadFile(file, inputRef.current.kind);
      setThumbs((t) => ({ ...t, [id]: URL.createObjectURL(file) }));
      const max = field.type === "photo" ? 1 : 3;
      update((i) => {
        const have = field.type === "photo" ? [] : i.photos[field.id] || [];
        return { ...i, photos: { ...i.photos, [field.id]: [...have, id].slice(-max) } };
      }, true);
      if (inputRef.current.kind === "tool_request" && field.type === "photo") {
        const r = await api<Described>("flow", { body: { action: "checkToolPhoto", input: inputRef.current } });
        setCheck(r.check || null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const removePhoto = (field: Field, id: string) =>
    update((i) => ({ ...i, photos: { ...i.photos, [field.id]: (i.photos[field.id] || []).filter((x) => x !== id) } }), true);

  const runAction = async (action: "match" | "readDowntime") => {
    setBusy(action);
    setNotice("");
    try {
      const r = await describe({ action, takeInput: true });
      if (r?.note) setNotice(r.note);
    } finally {
      setBusy("");
    }
  };

  const review = async () => {
    if (!inputRef.current) return;
    if (timer.current) window.clearTimeout(timer.current);
    setBusy("review");
    try {
      const r = await api<Described & { preview?: string }>("flow", { body: { action: "review", input: inputRef.current } });
      apply(r);
      if (r.preview) {
        setSubmissionId(newId());
        setPreview(r.preview);
      } else {
        setShowMissing(true);
        const first = r.missing?.[0] || Object.keys(r.errors || {})[0];
        if (first) document.getElementById(`f-${first}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const submit = async () => {
    if (!inputRef.current || busy) return;
    setBusy("save");
    setError("");
    try {
      const r = await api<{ ok: boolean; title?: string; notes?: string[] }>("flow", {
        body: { action: "save", input: inputRef.current, submissionId },
      });
      onDone(r.title || title, r.notes || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPreview(null);
    } finally {
      setBusy("");
    }
  };

  const discard = async () => {
    if (!window.confirm("ይህን ሪፖርት ሰርዝ? · Discard this report?")) return;
    await api("flow", { body: { action: "discard" } }).catch(() => {});
    onCancel();
  };

  if (refused) {
    return (
      <div className="card p-6 text-center">
        <p className="text-lg font-bold text-stone-800">{refused}</p>
        <button onClick={onCancel} className="mt-4 rounded-xl bg-clay-800 px-5 py-2.5 text-sm font-bold text-white">← ተመለስ · Back</button>
      </div>
    );
  }
  if (!input) {
    return <div className="card p-6 text-center text-sm text-stone-500">{error || "⏳ በመክፈት ላይ… · Opening…"}</div>;
  }

  return (
    <div className="space-y-4 pb-24">
      <div className="flex items-center justify-between gap-2">
        <h1 className="font-display text-lg font-bold text-stone-900">{title}</h1>
        <span className="text-[10px] font-bold uppercase tracking-widest text-green-700">● ተቀምጧል · autosaved</span>
      </div>

      {recent && (
        <div className="card border-clay-200 bg-clay-50/40 p-4">
          <p className="text-[10px] font-bold uppercase tracking-widest text-stone-400">የቅርብ ሽያጮች · Latest sales, all reporters (by sale date)</p>
          {recent.length === 0 ? (
            <p className="mt-1 text-sm text-stone-600">እስካሁን የተመዘገበ ሽያጭ የለም · No sales filed yet</p>
          ) : (
            <>
              <p className="mt-1 text-sm font-bold text-clay-900">የመጨረሻው የሽያጭ ቀን · Last sale date: {fmtDay(recent[0].day)}</p>
              <ul className="mt-2 space-y-1 text-xs text-stone-700">
                {recent.map((s, i) => (
                  <li key={i} className="flex flex-wrap justify-between gap-x-3">
                    <span>📅 {fmtDay(s.day)} · № {s.receiptNo || "—"} · {s.customer}{s.reportedBy ? ` · ${s.reportedBy}` : ""}</span>
                    <span className="tabular-nums text-stone-500">
                      {Math.round(s.total).toLocaleString("en-US")} ETB
                      {s.submittedAt ? ` · filed ${new Date(s.submittedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {fields.map((f) => {
        const flagged = showMissing && (missing.includes(f.id) || !!f.error);
        return (
          <section
            key={f.id}
            id={`f-${f.id}`}
            className={`card p-4 transition ${flagged ? "border-red-300 ring-2 ring-red-100" : ""}`}
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold leading-snug text-stone-900" dangerouslySetInnerHTML={{ __html: f.prompt }} />
                <p className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-stone-400">
                  {f.label}
                  {f.optional ? " · ካለ ብቻ (optional)" : ""}
                </p>
              </div>
            </div>
            <FieldInput
              field={f}
              input={input}
              busy={busy}
              thumbs={thumbs}
              onAnswer={setAnswer}
              onCell={(row, v) => update((i) => ({ ...i, tables: { ...i.tables, [f.id]: { ...(i.tables[f.id] || {}), [row]: v } } }))}
              onLines={(lines, immediate) => update((i) => ({ ...i, lines }), immediate)}
              onMatch={() => runAction("match")}
              onPhoto={(file) => addPhoto(f, file)}
              onRemovePhoto={(id) => removePhoto(f, id)}
              onReadDowntime={() => runAction("readDowntime")}
            />
            {f.id === "photo" && check && (
              <p className={`mt-2 rounded-lg p-2 text-xs ${check.checked ? (check.plausible ? "bg-green-50 text-green-800" : "bg-amber-50 text-amber-800") : "bg-stone-50 text-stone-500"}`}>
                🤖 {check.checked ? `${check.plausible ? "ፎቶው ይስማማል" : "ፎቶው አጠራጣሪ ነው"} · ${check.confidence}% · ${check.observations}` : "ፎቶው አልተፈተሸም · photo not checked"}
              </p>
            )}
            {f.error && <p className="mt-2 rounded-lg bg-red-50 p-2 text-xs text-red-700">{f.error}</p>}
            {showMissing && missing.includes(f.id) && !f.error && (
              <p className="mt-2 text-xs font-bold text-red-600">⚠️ ይህ ያስፈልጋል · This is needed</p>
            )}
          </section>
        );
      })}

      {notice && <p className="rounded-xl bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
      {error && <p className="whitespace-pre-line rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="fixed inset-x-0 bottom-0 z-40 border-t border-clay-100 bg-white/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        <div className="mx-auto flex max-w-3xl gap-2 xl:max-w-5xl">
          <button onClick={onCancel} className="rounded-xl border border-stone-200 px-3 py-3 text-xs font-bold text-stone-600" title="Kept for later">
            ⏸ በኋላ · Later
          </button>
          <button onClick={discard} className="rounded-xl border border-stone-200 px-3 py-3 text-xs font-bold text-red-600">
            🗑
          </button>
          <button
            onClick={review}
            disabled={!!busy || !online}
            className="flex-1 rounded-xl bg-clay-800 py-3 text-sm font-bold text-white shadow disabled:opacity-50 active:scale-[0.98]"
          >
            {busy === "review" ? "…" : `👁 ይገምግሙ · Review${missing.length ? ` (${missing.length} ቀሪ)` : ""}`}
          </button>
        </div>
      </div>

      {preview !== null && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 sm:items-center" onClick={() => setPreview(null)}>
          <div className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl animate-scale-in" onClick={(e) => e.stopPropagation()}>
            <p className="text-[10px] font-bold uppercase tracking-widest text-stone-400">ያረጋግጡ · Check before submitting</p>
            <div className="mt-2 rounded-xl bg-stone-50 p-4 text-sm leading-relaxed text-stone-800" dangerouslySetInnerHTML={{ __html: preview }} />
            <div className="mt-4 grid grid-cols-2 gap-3">
              <button onClick={() => setPreview(null)} className="rounded-xl border border-stone-200 py-3 text-sm font-bold text-stone-700">
                ✏️ አስተካክል · Edit
              </button>
              <button
                onClick={submit}
                disabled={busy === "save" || !online}
                className="rounded-xl bg-green-700 py-3 text-sm font-bold text-white shadow disabled:opacity-50 active:scale-[0.98]"
              >
                {busy === "save" ? "⏳ …" : "✅ አስገባ · Submit"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FieldInput({
  field: f,
  input,
  busy,
  thumbs,
  onAnswer,
  onCell,
  onLines,
  onMatch,
  onPhoto,
  onRemovePhoto,
  onReadDowntime,
}: {
  field: Field;
  input: Input;
  busy: string;
  thumbs: Record<string, string>;
  onAnswer: (id: string, v: string | number, immediate?: boolean) => void;
  onCell: (row: string, v: string) => void;
  onLines: (lines: Line[], immediate?: boolean) => void;
  onMatch: () => void;
  onPhoto: (file: File) => void;
  onRemovePhoto: (id: string) => void;
  onReadDowntime: () => void;
}) {
  const raw = input.answers[f.id];
  const value = raw === undefined || raw === null ? "" : String(raw);
  const base = "w-full rounded-xl border border-stone-200 bg-white px-3 py-3 text-base outline-none focus:border-clay-500 focus:ring-2 focus:ring-clay-100";

  switch (f.type) {
    case "date":
      return <input type="date" className={base} value={value} max={todayEat()} onChange={(e) => onAnswer(f.id, e.target.value, true)} />;
    case "month":
      return <input type="month" className={base} value={value} onChange={(e) => onAnswer(f.id, e.target.value, true)} />;
    case "number":
      return (
        <input
          type="text"
          inputMode="decimal"
          enterKeyHint="next"
          className={base}
          value={value}
          placeholder={f.optional ? "—" : "0"}
          onChange={(e) => onAnswer(f.id, e.target.value)}
          onKeyDown={focusNextOnEnter}
          data-nav
        />
      );
    case "text":
      return (
        <input
          type="text"
          className={base}
          value={value}
          placeholder={f.optional ? "ከሌለ ባዶ ይተዉት · leave blank if none" : ""}
          onChange={(e) => onAnswer(f.id, e.target.value)}
          onKeyDown={focusNextOnEnter}
          enterKeyHint="next"
          data-nav
        />
      );
    case "choice": {
      const choices = f.choices || [];
      const long = choices.length > 8;
      return (
        <div className="space-y-2">
          {long ? (
            <select className={base} value={value} onChange={(e) => onAnswer(f.id, e.target.value, true)}>
              <option value="">— ይምረጡ · choose —</option>
              {choices.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
          ) : (
            <div className={`grid gap-2 ${choices.length > 2 ? "sm:grid-cols-2" : "grid-cols-2"}`}>
              {choices.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => onAnswer(f.id, c.value, true)}
                  className={`rounded-xl border px-3 py-3 text-left text-sm font-semibold transition active:scale-[0.98] ${
                    value === c.value ? "border-clay-600 bg-clay-50 text-clay-900 ring-2 ring-clay-100" : "border-stone-200 bg-white text-stone-700 hover:border-clay-300"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
          {f.freeText && (
            <input
              type="text"
              className={base}
              placeholder="ወይም ይፃፉ · or type it"
              value={choices.some((c) => c.value === value) ? "" : value}
              onChange={(e) => onAnswer(f.id, e.target.value)}
            />
          )}
        </div>
      );
    }
    case "multichoice": {
      const picked = value.split(",").filter(Boolean);
      const toggle = (v: string) => {
        const next = picked.includes(v) ? picked.filter((x) => x !== v) : [...picked, v];
        if (f.maxTicks && next.length > f.maxTicks) return;
        onAnswer(f.id, next.join(","), true);
      };
      return (
        <div className={`grid gap-2 ${f.columns === 1 ? "" : "grid-cols-2"} ${(f.choices?.length || 0) > 10 ? "lg:grid-cols-3" : ""}`}>
          {(f.choices || []).map((c) => {
            const on = picked.includes(c.value);
            return (
              <button
                key={c.value}
                type="button"
                onClick={() => toggle(c.value)}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-sm transition active:scale-[0.98] ${
                  on ? "border-clay-600 bg-clay-50 font-semibold text-clay-900" : "border-stone-200 bg-white text-stone-700"
                }`}
              >
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-xs ${on ? "border-clay-700 bg-clay-700 text-white" : "border-stone-300"}`}>
                  {on ? "✓" : ""}
                </span>
                <span className="min-w-0">{c.label}</span>
              </button>
            );
          })}
          {f.maxTicks ? <p className="col-span-full text-[11px] text-stone-400">እስከ {f.maxTicks} · up to {f.maxTicks}</p> : null}
        </div>
      );
    }
    case "photo":
    case "photos": {
      const have = input.photos[f.id] || [];
      const max = f.type === "photo" ? 1 : 3;
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {have.map((id) => (
              <div key={id} className="relative h-24 w-24 overflow-hidden rounded-xl border border-stone-200 bg-stone-100">
                {thumbs[id] ? <img src={thumbs[id]} alt="" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-2xl">📷</span>}
                <button type="button" onClick={() => onRemovePhoto(id)} className="absolute right-1 top-1 rounded-full bg-black/60 px-1.5 text-xs text-white">✕</button>
              </div>
            ))}
            {have.length < max && (
              <label className="flex h-24 w-24 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-clay-200 text-clay-700 hover:bg-clay-50">
                <span className="text-2xl">{busy === `photo:${f.id}` ? "⏳" : "📷"}</span>
                <span className="text-[10px] font-bold">ፎቶ · Photo</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) onPhoto(file);
                  }}
                />
              </label>
            )}
          </div>
          {input.kind === "downtime" && (
            <button
              type="button"
              disabled={have.length === 0 || !!busy}
              onClick={onReadDowntime}
              className="rounded-xl bg-clay-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40"
            >
              {busy === "readDowntime" ? "⏳ እያነበብኩ ነው… · Reading…" : "🤖 ሉሁን አንብብ · Read the sheet"}
            </button>
          )}
        </div>
      );
    }
    case "table":
      return <TableField sections={f.table?.sections || []} cells={input.tables[f.id] || {}} onCell={onCell} />;
    case "lines":
      return <ItemPicker lines={input.lines} issue={!!f.lines?.issue} withCost={!!f.lines?.withCost} onChange={onLines} />;
    case "hours":
      return (
        <HoursField
          kinds={f.hours?.kinds || []}
          lines={f.hours?.lines || [1, 2, 3]}
          answers={input.answers}
          onChange={(key, v) => onAnswer(key, v)}
        />
      );
    default:
      return null;
  }
}
