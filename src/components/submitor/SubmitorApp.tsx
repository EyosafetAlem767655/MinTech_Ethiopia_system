"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useInstall } from "@/components/InstallPrompt";
import { api, requestsInFlight, setActivityToucher, setLoggedOutHandler } from "@/components/submitor/api";
import FlowForm from "@/components/submitor/FlowForm";
import CaptureForm from "@/components/submitor/CaptureForm";
import IngestChat from "@/components/submitor/IngestChat";
import OpsForm from "@/components/submitor/OpsForm";
import SalesReview from "@/components/submitor/SalesReview";

/**
 * The web Data Submitter: one shared device, many employees.
 *
 *   install screen (every open until installed) → login → home (their own
 *   reports, as the bot menu gives them) → a report → saved → home.
 *
 * Logged out after 2 minutes without a tap or key (owner, 29 Nov 2026), with a
 * 30-second warning first. The server enforces the same limit on its own; this
 * timer only makes it visible. Nothing about a person stays on the device: an
 * unfinished report is kept on the server for them.
 */

export interface Cap {
  key: string;
  button: string;
  en: string;
  mode: "llm" | "capture" | "ops_paste" | "asset_entry" | "manager";
  question: string;
  input: "photo" | "any";
  flow: string | null;
}
export interface Me {
  user: { name: string; positions: string };
  caps: Cap[];
  hrKinds: { key: string; button: string; en: string; question: string }[];
  draft: { kind: string; title: string; updatedAt: string } | null;
  today: { title: string; at: string }[];
}

type Screen =
  | { name: "home" }
  | { name: "flow"; cap?: Cap; resume?: boolean }
  | { name: "capture"; cap: Cap }
  | { name: "ingest"; cap: Cap }
  | { name: "ops"; cap: Cap }
  | { name: "sales"; cap: Cap }
  | { name: "done"; title: string; notes: string[] };

const IDLE_LIMIT = 120_000;
const WARN_AT = 90_000;
const PING_EVERY = 30_000;

export default function SubmitorApp() {
  const [mounted, setMounted] = useState(false);
  const [skipInstall, setSkipInstall] = useState(false);
  const { canInstall, installed, isIOS, promptInstall } = useInstall();
  const [me, setMe] = useState<Me | null>(null);
  const [checking, setChecking] = useState(true);
  const [screen, setScreen] = useState<Screen>({ name: "home" });
  const [loginNote, setLoginNote] = useState<string>("");
  const [online, setOnline] = useState(true);

  useEffect(() => {
    setMounted(true);
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const loadMe = useCallback(async () => {
    try {
      const r = await api<Me>("me");
      setMe(r);
      return r;
    } catch {
      setMe(null);
      return null;
    } finally {
      setChecking(false);
    }
  }, []);

  // An open session (a refresh within the 2 minutes) carries on.
  useEffect(() => {
    loadMe();
  }, [loadMe]);

  const endLocal = useCallback((note?: string) => {
    setMe(null);
    setScreen({ name: "home" });
    setLoginNote(note || "");
    // Leave nothing typed on the screen for the next person.
    if (typeof window !== "undefined") window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    setLoggedOutHandler((msg) => endLocal(msg));
    return () => setLoggedOutHandler(null);
  }, [endLocal]);

  const logout = useCallback(
    async (reason: "logout" | "idle" = "logout") => {
      await fetch("/api/submit/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) }).catch(() => {});
      endLocal(reason === "idle" ? "⏱ ለ2 ደቂቃ ምንም ስላልተደረገ ወጥተዋል። ያልጨረሱት ሪፖርት ተቀምጧል። · Logged out after 2 minutes idle — your unfinished report is kept." : "");
    },
    [endLocal]
  );

  /* ── Idle guard ── */
  const lastActivity = useRef(Date.now());
  const lastPing = useRef(Date.now());
  const [idleLeft, setIdleLeft] = useState<number | null>(null);

  useEffect(() => {
    if (!me) return;
    lastActivity.current = Date.now();
    lastPing.current = Date.now();
    const touch = () => {
      lastActivity.current = Date.now();
      if (Date.now() - lastPing.current > PING_EVERY && requestsInFlight() === 0) {
        lastPing.current = Date.now();
        fetch("/api/submit/ping", { method: "POST" })
          .then((r) => r.json().catch(() => ({})).then((b) => {
            if (r.status === 401 && b?.loggedOut) endLocal(String(b.error || ""));
          }))
          .catch(() => {});
      }
    };
    setActivityToucher(() => {
      lastActivity.current = Date.now();
      lastPing.current = Date.now();
    });
    const events = ["pointerdown", "keydown", "input", "scroll", "touchstart", "wheel"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true, capture: true }));
    const tick = window.setInterval(() => {
      if (requestsInFlight() > 0) lastActivity.current = Date.now();
      const idle = Date.now() - lastActivity.current;
      if (idle >= IDLE_LIMIT) {
        setIdleLeft(null);
        logout("idle");
      } else if (idle >= WARN_AT) setIdleLeft(Math.ceil((IDLE_LIMIT - idle) / 1000));
      else setIdleLeft(null);
    }, 1000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, touch, { capture: true }));
      window.clearInterval(tick);
      setActivityToucher(null);
    };
  }, [me, logout, endLocal]);

  if (!mounted) return <Splash />;

  // Ask to be installed every time it is opened in a browser, until it is.
  if (!installed && !skipInstall) {
    return <InstallGate canInstall={canInstall} isIOS={isIOS} promptInstall={promptInstall} onSkip={() => setSkipInstall(true)} />;
  }

  if (checking) return <Splash />;

  if (!me) {
    return (
      <Login
        note={loginNote}
        online={online}
        onLoggedIn={async () => {
          setLoginNote("");
          const r = await loadMe();
          if (r?.draft) setScreen({ name: "home" });
        }}
      />
    );
  }

  const openCap = (cap: Cap) => {
    // One unfinished report per person: a new one replaces it, so ask first.
    if (me.draft && !me.draft.kind.startsWith("ingest:") && cap.flow !== me.draft.kind && (cap.mode === "asset_entry" || cap.mode === "llm")) {
      if (!window.confirm(`ያልጨረሱት «${me.draft.title}» ይሰረዛል። ይቀጥሉ? · Your unfinished “${me.draft.title}” will be replaced. Continue?`)) return;
    }
    if (cap.flow && me.draft?.kind === cap.flow) return setScreen({ name: "flow", resume: true });
    if (cap.mode === "asset_entry") setScreen({ name: "flow", cap });
    else if (cap.mode === "capture") setScreen({ name: "capture", cap });
    else if (cap.mode === "llm") setScreen({ name: "ingest", cap });
    else if (cap.mode === "ops_paste") setScreen({ name: "ops", cap });
    else if (cap.mode === "manager") setScreen({ name: "sales", cap });
  };
  const goHome = () => {
    setScreen({ name: "home" });
    loadMe();
  };
  const finished = (title: string, notes: string[]) => setScreen({ name: "done", title, notes });

  return (
    <div className="min-h-screen bg-[#fbf7f4] pb-24">
      <Header name={me.user.name} onLogout={() => logout("logout")} onHome={screen.name === "home" ? undefined : goHome} />
      {!online && (
        <div className="bg-amber-100 px-4 py-2 text-center text-xs font-bold text-amber-900">
          📡 ኢንተርኔት የለም — የሞሉት አይጠፋም፣ ሲመለስ ያስገቡ። · Offline — nothing is lost; submit when back online.
        </div>
      )}
      <main className="mx-auto w-full max-w-3xl px-4 pt-4 xl:max-w-5xl">
        {screen.name === "home" && <Home me={me} onOpen={openCap} onResume={() => setScreen({ name: "flow", resume: true })} onDiscard={async () => {
          await api("flow", { body: { action: "discard" } }).catch(() => {});
          loadMe();
        }} />}
        {screen.name === "flow" && (
          <FlowForm cap={screen.cap} resume={screen.resume} online={online} onCancel={goHome} onDone={finished} />
        )}
        {screen.name === "capture" && <CaptureForm cap={screen.cap} hrKinds={me.hrKinds} online={online} onCancel={goHome} onDone={finished} />}
        {screen.name === "ingest" && <IngestChat cap={screen.cap} online={online} onCancel={goHome} onDone={finished} />}
        {screen.name === "ops" && <OpsForm cap={screen.cap} online={online} onCancel={goHome} onDone={finished} />}
        {screen.name === "sales" && <SalesReview onBack={goHome} />}
        {screen.name === "done" && <Done title={screen.title} notes={screen.notes} onNew={goHome} onLogout={() => logout("logout")} />}
      </main>
      {idleLeft !== null && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-6" onClick={() => (lastActivity.current = Date.now())}>
          <div className="card w-full max-w-sm p-6 text-center animate-scale-in">
            <p className="text-4xl">⏱</p>
            <p className="mt-2 font-display text-lg font-bold text-stone-900">አሉ? · Still there?</p>
            <p className="mt-1 text-sm text-stone-600">
              በ<b>{idleLeft}</b> ሰከንድ ውስጥ ይወጣሉ። · Logging out in <b>{idleLeft}</b> s.
            </p>
            <button className="mt-4 w-full rounded-xl bg-clay-800 py-3 text-sm font-bold text-white" onClick={() => (lastActivity.current = Date.now())}>
              ✋ እዚህ ነኝ · I&apos;m here
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Splash() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#fbf7f4]">
      <div className="text-center">
        <p className="text-4xl">📋</p>
        <p className="mt-2 font-display text-sm font-bold text-clay-800">MinTech Data Submitter</p>
      </div>
    </div>
  );
}

function Header({ name, onLogout, onHome }: { name: string; onLogout: () => void; onHome?: () => void }) {
  return (
    <header className="sticky top-0 z-50 border-b border-clay-100 bg-white/95 backdrop-blur pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-2.5 xl:max-w-5xl">
        {onHome ? (
          <button onClick={onHome} className="rounded-lg px-2 py-1.5 text-sm font-bold text-clay-800 hover:bg-clay-50" aria-label="Home">
            ← ዋና ገጽ
          </button>
        ) : (
          <span className="text-xl">📋</span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-stone-900">{name}</p>
          <p className="text-[10px] font-bold uppercase tracking-widest text-stone-400">MinTech Data Submitter</p>
        </div>
        <button onClick={onLogout} className="rounded-full border border-clay-200 px-3 py-1.5 text-xs font-bold text-clay-800 hover:bg-clay-50 active:scale-95">
          🚪 ውጣ · Log out
        </button>
      </div>
    </header>
  );
}

function InstallGate({
  canInstall,
  isIOS,
  promptInstall,
  onSkip,
}: {
  canInstall: boolean;
  isIOS: boolean;
  promptInstall: () => Promise<boolean>;
  onSkip: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-clay-800 to-clay-950 p-6">
      <div className="card w-full max-w-md p-7 text-center animate-scale-in">
        <img src="/icons/icon-192.png" alt="" className="mx-auto h-20 w-20 rounded-2xl shadow" />
        <h1 className="mt-4 font-display text-xl font-bold text-stone-900">MinTech Data Submitter</h1>
        <p className="mt-1 text-sm text-stone-600">
          ይህን መተግበሪያ በዚህ መሣሪያ ላይ ይጫኑ — ሁሉም ሠራተኞች በራሳቸው ስም እና የይለፍ ቃል ሪፖርት ያስገባሉ።
        </p>
        <p className="mt-1 text-xs text-stone-500">Install this app on this device. Every employee files their reports with their own name and password.</p>
        {canInstall ? (
          <button
            onClick={async () => {
              const ok = await promptInstall();
              if (!ok) return;
            }}
            className="mt-5 w-full rounded-xl bg-clay-800 py-3.5 text-base font-bold text-white shadow active:scale-[0.98]"
          >
            📲 ጫን · Install
          </button>
        ) : isIOS ? (
          <div className="mt-5 rounded-xl bg-clay-50 p-4 text-left text-sm text-stone-700">
            <p className="font-bold">iPhone / iPad:</p>
            <p>1. ከታች ያለውን <b>Share</b> (⬆️) ይንኩ · Tap <b>Share</b></p>
            <p>2. <b>Add to Home Screen</b> ይምረጡ · Choose <b>Add to Home Screen</b></p>
          </div>
        ) : (
          <div className="mt-5 rounded-xl bg-clay-50 p-4 text-left text-sm text-stone-700">
            <p>በ <b>Chrome</b> ወይም <b>Edge</b> ይክፈቱት፣ ከዚያ በአድራሻ መስመሩ ያለውን የመጫኛ ምልክት (⊕) ወይም ከምናሌው «Install app» ይጫኑ።</p>
            <p className="mt-1 text-xs text-stone-500">Open it in Chrome or Edge and use the install icon in the address bar, or “Install app” in the menu.</p>
          </div>
        )}
        <button onClick={onSkip} className="mt-3 w-full rounded-xl py-2.5 text-sm font-bold text-stone-500 hover:bg-stone-50">
          አሁን አይደለም — በአሳሹ ቀጥል · Not now, continue in the browser
        </button>
      </div>
    </div>
  );
}

function Login({ note, online, onLoggedIn }: { note: string; online: boolean; onLoggedIn: () => void }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("login", { body: { name, password } });
      setName("");
      setPassword("");
      onLoggedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPassword("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-clay-800 to-clay-950 p-5">
      <form onSubmit={submit} autoComplete="off" className="card w-full max-w-sm p-7 animate-scale-in">
        <div className="text-center">
          <img src="/icons/icon-192.png" alt="" className="mx-auto h-14 w-14 rounded-xl" />
          <h1 className="mt-3 font-display text-lg font-bold text-stone-900">ይግቡ · Log in</h1>
          <p className="text-xs text-stone-500">በቦቱ ላይ በሚገቡበት ስም እና የይለፍ ቃል · Your bot name and password</p>
        </div>
        {note && <p className="mt-4 whitespace-pre-line rounded-lg bg-amber-50 p-3 text-xs font-medium text-amber-900">{note}</p>}
        <label className="mt-5 block text-[10px] font-bold uppercase tracking-widest text-stone-400">ሙሉ ስም · Full name</label>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          autoCapitalize="words"
          spellCheck={false}
          name="mt-sub-name"
          className="mt-1 w-full rounded-xl border border-stone-200 px-3 py-3 text-base outline-none focus:border-clay-500 focus:ring-2 focus:ring-clay-100"
          placeholder="ለምሳሌ Yohannes Tesfaye"
          autoFocus
        />
        <label className="mt-4 block text-[10px] font-bold uppercase tracking-widest text-stone-400">የይለፍ ቃል · Password</label>
        <div className="relative mt-1">
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type={show ? "text" : "password"}
            autoComplete="new-password"
            name="mt-sub-pass"
            className="w-full rounded-xl border border-stone-200 px-3 py-3 pr-12 text-base outline-none focus:border-clay-500 focus:ring-2 focus:ring-clay-100"
          />
          <button type="button" onClick={() => setShow((s) => !s)} className="absolute inset-y-0 right-2 px-2 text-lg" aria-label="Show password">
            {show ? "🙈" : "👁"}
          </button>
        </div>
        {error && <p className="mt-3 whitespace-pre-line rounded-lg bg-red-50 p-3 text-xs font-medium text-red-700">{error}</p>}
        <button
          disabled={busy || !online || !name.trim() || !password}
          className="mt-5 w-full rounded-xl bg-clay-800 py-3.5 text-base font-bold text-white shadow disabled:opacity-50 active:scale-[0.98]"
        >
          {busy ? "…" : "ግባ · Log in"}
        </button>
        {!online && <p className="mt-2 text-center text-xs text-amber-700">📡 ኢንተርኔት የለም · No internet</p>}
        <p className="mt-4 text-center text-[11px] text-stone-400">
          🔒 ለ2 ደቂቃ ምንም ካልተደረገ በራሱ ይወጣል። · Logs out automatically after 2 minutes idle.
        </p>
      </form>
    </div>
  );
}

function Home({ me, onOpen, onResume, onDiscard }: { me: Me; onOpen: (c: Cap) => void; onResume: () => void; onDiscard: () => void }) {
  const isIngestDraft = me.draft?.kind.startsWith("ingest:");
  return (
    <div className="space-y-5">
      <div>
        <p className="font-display text-xl font-bold text-stone-900">ሰላም, {me.user.name.split(" ")[0]} 👋</p>
        {me.user.positions && <p className="text-xs text-stone-500">{me.user.positions}</p>}
      </div>

      {me.draft && !isIngestDraft && (
        <div className="card flex flex-wrap items-center gap-3 border-amber-200 bg-amber-50 p-4">
          <span className="text-2xl">📝</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-stone-900">ያልጨረሱት ሪፖርት · Unfinished report</p>
            <p className="text-xs text-stone-600">{me.draft.title} · {new Date(me.draft.updatedAt).toLocaleString()}</p>
          </div>
          <button onClick={onResume} className="rounded-xl bg-clay-800 px-4 py-2 text-sm font-bold text-white active:scale-95">
            ▶ ቀጥል · Continue
          </button>
          <button onClick={onDiscard} className="rounded-xl px-3 py-2 text-xs font-bold text-stone-500 hover:bg-white">
            🗑 ሰርዝ · Discard
          </button>
        </div>
      )}

      <div>
        <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-stone-400">ሪፖርት ይምረጡ · Choose a report</p>
        {me.caps.length === 0 ? (
          <p className="card p-5 text-sm text-stone-600">ለእርስዎ የተመደበ ሪፖርት የለም። · No reports are assigned to you.</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {me.caps.map((c) => (
              <button
                key={c.key}
                onClick={() => onOpen(c)}
                className="card flex min-h-[96px] flex-col items-start justify-between p-4 text-left transition hover:border-clay-300 hover:shadow-md active:scale-[0.98]"
              >
                <span className="text-sm font-bold leading-snug text-stone-900">{c.button}</span>
                <span className="mt-2 text-[11px] text-stone-500">{c.en.replace(/^\S+\s/, "")}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {me.today.length > 0 && (
        <div className="card p-4">
          <p className="text-[10px] font-bold uppercase tracking-widest text-stone-400">ዛሬ ያስገቡት · Submitted today</p>
          <ul className="mt-2 space-y-1">
            {me.today.map((t, i) => (
              <li key={i} className="flex justify-between text-sm text-stone-700">
                <span>✅ {t.title}</span>
                <span className="text-xs text-stone-400">{new Date(t.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Done({ title, notes, onNew, onLogout }: { title: string; notes: string[]; onNew: () => void; onLogout: () => void }) {
  return (
    <div className="card mx-auto max-w-lg p-7 text-center animate-scale-in">
      <p className="text-5xl">✅</p>
      <p className="mt-3 font-display text-lg font-bold text-stone-900">{title} ተመዝግቧል · Saved</p>
      <p className="text-sm text-stone-500">በዳሽቦርዱ ላይ ይታያል። · It is on the dashboard now.</p>
      {notes.length > 0 && (
        <div className="mt-4 space-y-1 rounded-xl bg-stone-50 p-3 text-left text-sm text-stone-700">
          {notes.map((n, i) => (
            <p key={i}>{n}</p>
          ))}
        </div>
      )}
      <div className="mt-6 grid grid-cols-2 gap-3">
        <button onClick={onNew} className="rounded-xl bg-clay-800 py-3 text-sm font-bold text-white active:scale-95">
          ➕ ሌላ ሪፖርት · New report
        </button>
        <button onClick={onLogout} className="rounded-xl border border-clay-200 py-3 text-sm font-bold text-clay-800 active:scale-95">
          🚪 ውጣ · Log out
        </button>
      </div>
    </div>
  );
}
