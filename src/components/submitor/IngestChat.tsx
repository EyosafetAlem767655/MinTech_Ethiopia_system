"use client";

import { useEffect, useRef, useState } from "react";
import { api, uploadFile } from "@/components/submitor/api";
import type { Cap } from "@/components/submitor/SubmitorApp";

/**
 * The AI document reports (receipt, damage claim, purchase items…) as a short
 * conversation, as in the bot: send a photo, Excel sheet or text; the AI asks
 * for whatever is missing; the record is saved once it is complete.
 */
interface Msg { from: "bot" | "me"; html: string; img?: string }

export default function IngestChat({
  cap,
  online,
  onCancel,
  onDone,
}: {
  cap: Cap;
  online: boolean;
  onCancel: () => void;
  onDone: (title: string, notes: string[]) => void;
}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [file, setFile] = useState<{ file: File; url?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [savedReply, setSavedReply] = useState("");
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<{ question: string }>("ingest", { body: { action: "start", cap: cap.key } })
      .then((r) => setMsgs([{ from: "bot", html: r.question }]))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [cap.key]);
  useEffect(() => end.current?.scrollIntoView({ behavior: "smooth" }), [msgs]);

  const send = async () => {
    if (busy || (!text.trim() && !file)) return;
    setBusy(true);
    setError("");
    const mine: Msg = { from: "me", html: escapeHtml(text) || (file ? `📎 ${escapeHtml(file.file.name)}` : ""), img: file?.url };
    setMsgs((m) => [...m, mine]);
    try {
      const fileId = file ? await uploadFile(file.file, cap.key) : undefined;
      const r = await api<{ question?: string; done?: boolean; reply?: string }>("ingest", { body: { action: "send", text, fileId } });
      setText("");
      setFile(null);
      if (r.done) {
        setSavedReply(r.reply || "");
        onDone(cap.button, [stripTags(r.reply || "")]);
      } else {
        setMsgs((m) => [...m, { from: "bot", html: r.question || r.reply || "" }]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <h1 className="font-display text-lg font-bold text-stone-900">{cap.button}</h1>
      <div className="card max-h-[60vh] space-y-2 overflow-y-auto p-4">
        {msgs.map((m, i) => (
          <div key={i} className={`flex ${m.from === "me" ? "justify-end" : ""}`}>
            <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.from === "me" ? "bg-clay-800 text-white" : "bg-stone-100 text-stone-800"}`}>
              {m.img && <img src={m.img} alt="" className="mb-1 max-h-40 rounded-lg" />}
              <span dangerouslySetInnerHTML={{ __html: m.html }} />
            </div>
          </div>
        ))}
        {busy && <p className="text-xs text-stone-400">⏳ እያነበብኩ ነው… · Reading…</p>}
        {savedReply && <p className="text-sm text-green-700" dangerouslySetInnerHTML={{ __html: savedReply }} />}
        <div ref={end} />
      </div>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="card flex items-end gap-2 p-2">
        <label className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-clay-200 text-xl" title="Photo or Excel">
          {file ? "✅" : "📎"}
          <input
            type="file"
            accept="image/*,.xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) setFile({ file: f, url: /^image\//.test(f.type) ? URL.createObjectURL(f) : undefined });
            }}
          />
        </label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          className="min-h-[44px] flex-1 rounded-xl border border-stone-200 p-2 text-base outline-none focus:border-clay-500"
          placeholder={cap.input === "photo" ? "ፎቶውን ያያይዙ፣ ዝርዝሩን ይፃፉ · Attach the photo and add details" : "ይፃፉ · Type here"}
        />
        <button onClick={send} disabled={busy || !online || (!text.trim() && !file)} className="h-11 shrink-0 rounded-xl bg-clay-800 px-4 text-sm font-bold text-white disabled:opacity-40">
          ላክ
        </button>
      </div>
      <button
        onClick={async () => {
          await api("ingest", { body: { action: "discard" } }).catch(() => {});
          onCancel();
        }}
        className="text-sm font-bold text-stone-500"
      >
        ← ሰርዝ · Cancel
      </button>
    </div>
  );
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const stripTags = (s: string) => s.replace(/<[^>]+>/g, "");
