import { useEffect, useMemo, useRef, useState } from "react";

import { useBridgeService } from "../../context/bridge-context";
import type { BridgeState } from "../../contracts/bridge-service";
import { useAllowlist } from "../../hooks/use-allowlist";
import { useBridgeState } from "../../hooks/use-bridge-state";
import { useTaskEvents } from "../../hooks/use-task-events";
import type { TaskEvent } from "../../runtime-protocol";
import type { ActiveSession } from "../../session-manager";

const HIDE_KEY_PREFIX = "zapvol-ball-hidden:";

type BallMode = "disconnected" | "untrusted" | "trusted-idle" | "active";

export default function App() {
  const state = useBridgeState();
  const { entries: allowlist } = useAllowlist();
  const domain = useCurrentDomain();
  const tabId = useSenderTabId();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useHiddenPerDomain(domain);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const mode = useMemo<BallMode>(() => computeMode(state, allowlist, domain), [state, allowlist, domain]);
  // Multi-session means the same domain can have several concurrent sessions
  // (user tab + BUA tab). The floating ball should show the status of *this*
  // tab — bind on (tabId, domain), not on domain alone.
  const activeSession = useMemo<ActiveSession | null>(() => {
    if (!state || !domain || tabId === null) return null;
    return state.activeSessions.find((s) => s.tabId === tabId && s.domain === domain) ?? null;
  }, [state, domain, tabId]);

  // Close the panel when the user clicks outside of it; Escape also closes.
  // Events are retargeted to the shadow host at the window level (shadow DOM encapsulation),
  // so `e.target` is the host, not our inner ref — use `composedPath()` to see the real path
  // across the shadow boundary.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (!rootRef.current) return;
      const path = e.composedPath();
      if (path.includes(rootRef.current)) return;
      setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("mousedown", onPointerDown, { capture: true });
    window.addEventListener("keydown", onKey, { capture: true });
    return () => {
      window.removeEventListener("mousedown", onPointerDown, { capture: true });
      window.removeEventListener("keydown", onKey, { capture: true });
    };
  }, [open]);

  if (hidden) return null;
  if (!domain) return null; // not http(s), already filtered by matches but double-guard

  return (
    <div
      ref={rootRef}
      className="fixed top-1/2 right-3 z-[2147483646] -translate-y-1/2 font-sans"
      style={{ isolation: "isolate" }}
    >
      {open && (
        <Panel
          state={state}
          domain={domain}
          mode={mode}
          session={activeSession}
          onClose={() => setOpen(false)}
          onHide={() => {
            setHidden(true);
            setOpen(false);
          }}
        />
      )}
      <Ball mode={mode} onClick={() => setOpen((v) => !v)} open={open} />
    </div>
  );
}

function Ball({ mode, onClick, open }: { mode: BallMode; onClick: () => void; open: boolean }) {
  const ringClass =
    mode === "active"
      ? "ring-2 ring-emerald-400 shadow-[0_0_0_4px_rgba(52,211,153,0.15)]"
      : mode === "trusted-idle"
        ? "ring-1 ring-pink-400/40"
        : "ring-1 ring-neutral-300";
  const dotClass =
    mode === "active"
      ? "bg-emerald-500 animate-pulse"
      : mode === "trusted-idle"
        ? "bg-pink-500"
        : mode === "untrusted"
          ? "bg-neutral-400"
          : "bg-neutral-300";

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Zapvol Browser Bridge"
      aria-expanded={open}
      className={`group relative flex size-11 items-center justify-center rounded-full bg-white/95 backdrop-blur-sm transition hover:scale-105 hover:bg-white ${ringClass}`}
      style={{ boxShadow: "0 4px 12px rgba(0,0,0,0.12)" }}
    >
      <ZapvolMark />
      <span
        className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-white ${dotClass}`}
        aria-hidden
      />
    </button>
  );
}

function ZapvolMark() {
  // Minimal inline mark — avoids loading /zapvol.svg across shadow root (path resolution varies).
  return (
    <svg viewBox="0 0 24 24" className="size-5 text-pink-600" fill="none" aria-hidden>
      <path
        d="M6 4h12l-8 10h8l-4 6"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Panel({
  state,
  domain,
  mode,
  session,
  onClose,
  onHide,
}: {
  state: BridgeState | null;
  domain: string;
  mode: BallMode;
  session: ActiveSession | null;
  onClose: () => void;
  onHide: () => void;
}) {
  return (
    <div
      className="absolute top-1/2 right-14 w-[300px] -translate-y-1/2 rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-800 shadow-2xl"
      role="dialog"
      aria-label="Zapvol"
    >
      <header className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ZapvolMark />
          <span className="text-sm font-semibold">Zapvol</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800"
          aria-label="Close panel"
        >
          <XIcon />
        </button>
      </header>

      {mode === "disconnected" ? (
        <DisconnectedBlock />
      ) : mode === "active" && session ? (
        <ActiveBlock domain={domain} session={session} />
      ) : mode === "trusted-idle" ? (
        <TrustedIdleBlock domain={domain} state={state} />
      ) : (
        <UntrustedBlock domain={domain} />
      )}

      {mode !== "disconnected" && mode !== "untrusted" && <TaskStatusStrip />}

      <footer className="mt-3 flex items-center justify-between border-t border-neutral-100 pt-2 text-[10px] text-neutral-500">
        <button type="button" className="hover:text-neutral-700" onClick={onHide}>
          Hide on this site
        </button>
        <a
          href={chrome.runtime.getURL("options.html")}
          target="_blank"
          rel="noreferrer"
          className="hover:text-neutral-700"
        >
          Manage
        </a>
      </footer>
    </div>
  );
}

function TaskStatusStrip() {
  const events = useTaskEvents();
  const last = events[events.length - 1] ?? null;
  if (!last) return null;
  const label = describeTaskEvent(last);
  const tone = toneFor(last);
  return (
    <div className={`mt-3 flex items-center gap-2 rounded border px-2 py-1.5 text-[11px] ${tone.container}`}>
      <span className={`inline-block size-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden />
      <span className="truncate">{label}</span>
    </div>
  );
}

function describeTaskEvent(e: TaskEvent): string {
  if (e.type === "task_started") return `Task started · ${e.taskId.slice(0, 8)}`;
  if (e.type === "task_milestone") {
    const base = `${e.actionType}${e.domain ? ` on ${e.domain}` : ""}`;
    return e.ok ? base : `${base} · ${e.message ?? "error"}`;
  }
  if (e.type === "task_completed") return `Task completed${e.summary ? ` · ${e.summary}` : ""}`;
  return `Task failed · ${e.error.code}${e.error.message ? `: ${e.error.message}` : ""}`;
}

function toneFor(e: TaskEvent): { container: string; dot: string } {
  if (e.type === "task_failed" || (e.type === "task_milestone" && !e.ok)) {
    return { container: "border-red-200 bg-red-50 text-red-700", dot: "bg-red-500" };
  }
  if (e.type === "task_completed") {
    return { container: "border-emerald-200 bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" };
  }
  return { container: "border-amber-200 bg-amber-50 text-amber-700", dot: "bg-amber-500 animate-pulse" };
}

function DisconnectedBlock() {
  return (
    <div className="flex flex-col gap-2 text-xs">
      <p className="text-neutral-700">Zapvol isn't connected in this Chrome yet.</p>
      <p className="text-neutral-500">Open the extension popup to authorize.</p>
    </div>
  );
}

function UntrustedBlock({ domain }: { domain: string }) {
  const svc = useBridgeService();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const attemptedRef = useRef(false);

  useEffect(() => {
    // The user's intent is already clear — they opened the ball on a site they're
    // looking at. Auto-trust on mount so "click ball = trust" is the whole ceremony.
    // State will flip to "active" on success via the bridge-state broadcast.
    if (attemptedRef.current) return;
    attemptedRef.current = true;
    svc
      .approveSenderTab(domain)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setPending(false));
  }, [svc, domain]);

  async function retry() {
    setPending(true);
    setError(null);
    try {
      await svc.approveSenderTab(domain);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  if (pending) {
    return (
      <div className="flex flex-col gap-3">
        <DomainRow domain={domain} />
        <p className="text-xs text-neutral-600">Trusting {domain} for 24 hours…</p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="flex flex-col gap-3">
        <DomainRow domain={domain} />
        <p className="text-xs text-red-600">{error}</p>
        <button
          type="button"
          onClick={() => void retry()}
          className="rounded-md bg-pink-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-pink-500"
        >
          Try again
        </button>
      </div>
    );
  }
  // Shouldn't hit this — on success, mode flips to "active" via broadcast.
  return (
    <div className="flex flex-col gap-3">
      <DomainRow domain={domain} />
      <p className="text-xs text-emerald-700">Trusted.</p>
    </div>
  );
}

function TrustedIdleBlock({ domain, state: _state }: { domain: string; state: BridgeState | null }) {
  return (
    <div className="flex flex-col gap-3">
      <DomainRow domain={domain} trusted />
      <p className="text-xs text-neutral-600">
        Trusted. Describe what to do and Zapvol will start a session and run it here.
      </p>
      <TaskPromptForm domain={domain} autoApprove submitLabel="Start & run" />
    </div>
  );
}

/**
 * Inline task prompt form. `autoApprove` = true also calls `approveSenderTab` before triggering the task
 * (used on trusted-idle domains that don't yet have an active session).
 */
function TaskPromptForm({
  domain,
  autoApprove = false,
  submitLabel = "Run",
}: {
  domain: string;
  autoApprove?: boolean;
  submitLabel?: string;
}) {
  const svc = useBridgeService();
  const [prompt, setPrompt] = useState("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit() {
    const trimmed = prompt.trim();
    if (!trimmed || pending) return;
    setPending(true);
    setError(null);
    setStatus(null);
    try {
      if (autoApprove) {
        setStatus("Starting session…");
        await svc.approveSenderTab(domain);
      }
      setStatus("Dispatching task…");
      const selection = window.getSelection()?.toString().trim() || undefined;
      await svc.triggerTask({
        prompt: trimmed,
        pageUrl: window.location.href,
        pageTitle: document.title,
        pageDomain: domain,
        selection,
      });
      setStatus("Task started");
      setPrompt("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStatus(null);
    } finally {
      setPending(false);
    }
  }

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    // Focus on mount — textarea only renders once the panel opens, so this fires at the right time.
    const id = setTimeout(() => textareaRef.current?.focus(), 30);
    return () => clearTimeout(id);
  }, []);

  return (
    <div className="flex flex-col gap-2">
      <textarea
        ref={textareaRef}
        rows={3}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            void handleSubmit();
          }
        }}
        placeholder="What should the agent do on this page?"
        className="w-full resize-none rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs text-neutral-800 outline-none placeholder:text-neutral-400 focus:border-pink-500"
      />
      <button
        type="button"
        onClick={() => void handleSubmit()}
        disabled={!prompt.trim() || pending}
        className="rounded-md bg-pink-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-pink-500 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? (status ?? "Running…") : submitLabel}
      </button>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {!error && status && !pending && <p className="text-xs text-emerald-600">{status}</p>}
    </div>
  );
}

function ActiveBlock({ domain, session }: { domain: string; session: ActiveSession }) {
  const svc = useBridgeService();
  const remainingMs = useRemainingMs(session.expiresAt);
  const remainingLabel = formatRemaining(remainingMs);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-emerald-600 uppercase">
          <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden />
          Active
        </div>
        <span className="font-mono text-[10px] text-neutral-500">
          {remainingLabel} · {session.actionCount} {session.actionCount === 1 ? "action" : "actions"}
        </span>
      </div>
      <DomainRow domain={domain} trusted />
      <TaskPromptForm domain={domain} submitLabel="Run" />
      <button
        type="button"
        onClick={() => void svc.stopSession(session.tabId)}
        className="rounded-md border border-red-200 bg-red-50 px-2 py-1.5 text-[11px] font-medium text-red-700 transition hover:bg-red-100"
      >
        Stop session
      </button>
    </div>
  );
}

function DomainRow({ domain, trusted }: { domain: string; trusted?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5">
      <span className="truncate font-mono text-[11px] text-neutral-800">{domain}</span>
      {trusted && (
        <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-semibold tracking-wide text-emerald-700 uppercase">
          Trusted
        </span>
      )}
    </div>
  );
}

function XIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" aria-hidden>
      <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function computeMode(
  state: BridgeState | null,
  allowlist: ReturnType<typeof useAllowlist>["entries"],
  domain: string | null,
): BallMode {
  if (!domain) return "disconnected";
  if (!state || !state.hasConfig || state.wsState.kind !== "connected") return "disconnected";
  const active = state.activeSessions.some((s) => s.domain === domain);
  if (active) return "active";
  const trusted = allowlist?.some((e) => e.domain === domain) ?? false;
  return trusted ? "trusted-idle" : "untrusted";
}

/**
 * Ask the background for our own tabId. Content scripts don't have a direct
 * `chrome.tabs.getCurrent` — background resolves via the sendMessage sender.
 * Cached per mount; the tabId is stable for the page's lifetime.
 */
function useSenderTabId(): number | null {
  const svc = useBridgeService();
  const [tabId, setTabId] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    void svc
      .getSenderTabId()
      .then((id) => {
        if (active) setTabId(id);
      })
      .catch((err: unknown) => {
        console.warn("[zapvol] getSenderTabId failed", err);
      });
    return () => {
      active = false;
    };
  }, [svc]);
  return tabId;
}

function useCurrentDomain(): string | null {
  const [domain] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const host = window.location.hostname.toLowerCase();
      const protocol = window.location.protocol;
      if (protocol !== "http:" && protocol !== "https:") return null;
      return host || null;
    } catch {
      return null;
    }
  });
  return domain;
}

function useHiddenPerDomain(domain: string | null): [boolean, (next: boolean) => void] {
  const key = domain ? HIDE_KEY_PREFIX + domain : null;
  const [hidden, setHidden] = useState<boolean>(false);
  useEffect(() => {
    if (!key) return;
    try {
      setHidden(sessionStorage.getItem(key) === "1");
    } catch {
      // sandboxed page — ignore
    }
  }, [key]);
  function write(next: boolean) {
    setHidden(next);
    if (!key) return;
    try {
      if (next) sessionStorage.setItem(key, "1");
      else sessionStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
  return [hidden, write];
}

function formatRemaining(remainingMs: number | null): string {
  if (remainingMs === null) return "…";
  if (remainingMs <= 0) return "expired";
  const totalSec = Math.floor(remainingMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
  return `${seconds}s`;
}

function useRemainingMs(expiresAt: number): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const immediate = setTimeout(() => setNow(Date.now()), 0);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(immediate);
      clearInterval(tick);
    };
  }, []);
  return now === null ? null : Math.max(0, expiresAt - now);
}
