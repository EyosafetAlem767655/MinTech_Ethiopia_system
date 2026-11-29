"use client";

import { useState } from "react";
import { api, uploadFile } from "@/components/submitor/api";
import type { Cap } from "@/components/submitor/SubmitorApp";

/** 📝 Daily report and 👥 HR report: text, optional photos. HR first asks which kind. */
export default function CaptureForm({
  cap,
  hrKinds,
  online,
  onCancel,
  onDone,
}: {
  cap: Cap;
  hrKinds: { key: string; button: string; en: string; question: string }[];
  online: boolean;
  onCancel: () => void;
  onDone: (title: string, notes: string[]) => void;
}) {
  const [hrKind, setHrKind] = useState<string>("");
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<{ id: string; url: string }[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  if (cap.key === "hr" && !hrKind) {
    return (
      <div className="space-y-3">
        <h1 className="font-display text-lg font-bold text-stone-900">{cap.button}</h1>
        {hrKinds.map((k) => (
          <button key={k.key} onClick={() => setHrKind(k.key)} className="card block w-full p-4 text-left active:scale-[0.99]">
            <p className="text-sm font-bold text-stone-900">{k.button}</p>
            <p className="text-xs text-stone-500">{k.en}</p>
          </button>
        ))}
        <button onClick={onCancel} className="text-sm font-bold text-stone-500">← ተመለስ · Back</button>
      </div>
    );
  }
  const question = cap.key === "hr" ? hrKinds.find((k) => k.key === hrKind)?.question || cap.question : cap.question;

  const submit = async () => {
    setBusy("save");
    setError("");
    try {
      const r = await api<{ title: string }>("capture", { body: { cap: cap.key, hrKind, text, photos: photos.map((p) => p.id) } });
      onDone(r.title, []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="font-display text-lg font-bold text-stone-900">{cap.button}</h1>
      <div className="card p-4">
        <p className="text-sm font-semibold text-stone-900">{question}</p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          className="mt-3 w-full rounded-xl border border-stone-200 p-3 text-base outline-none focus:border-clay-500 focus:ring-2 focus:ring-clay-100"
          placeholder="ይፃፉ… · Write here…"
        />
        <div className="mt-3 flex flex-wrap gap-2">
          {photos.map((p) => (
            <div key={p.id} className="relative h-20 w-20 overflow-hidden rounded-xl border">
              <img src={p.url} alt="" className="h-full w-full object-cover" />
              <button onClick={() => setPhotos((x) => x.filter((y) => y.id !== p.id))} className="absolute right-1 top-1 rounded-full bg-black/60 px-1.5 text-xs text-white">✕</button>
            </div>
          ))}
          {photos.length < 5 && (
            <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-clay-200 text-clay-700">
              <span className="text-xl">{busy === "photo" ? "⏳" : "📷"}</span>
              <span className="text-[10px] font-bold">ፎቶ (ካለ)</span>
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setBusy("photo");
                  try {
                    const id = await uploadFile(file, cap.key);
                    setPhotos((x) => [...x, { id, url: URL.createObjectURL(file) }]);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  } finally {
                    setBusy("");
                  }
                }}
              />
            </label>
          )}
        </div>
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <button onClick={onCancel} className="rounded-xl border border-stone-200 px-4 py-3 text-sm font-bold text-stone-600">← ተመለስ</button>
        <button
          onClick={submit}
          disabled={!text.trim() || !!busy || !online}
          className="flex-1 rounded-xl bg-green-700 py-3 text-sm font-bold text-white disabled:opacity-50"
        >
          {busy === "save" ? "⏳ …" : "✅ አስገባ · Submit"}
        </button>
      </div>
    </div>
  );
}
