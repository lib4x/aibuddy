import { useEffect, useMemo, useRef, useState } from "react";

import { useBridgeService } from "../../context/bridge-context";
import { useBridgeState } from "../../hooks/use-bridge-state";
import { useTaskEvents } from "../../hooks/use-task-events";
import type { TaskEvent } from "../../runtime-protocol";
import type { ActiveSession } from "../../session-manager";

const HIDE_KEY_PREFIX = "aibuddy-ball-hidden:";

/**
 * Floating ball — renders on any http(s) page, but only when the agent has an
 * active session on the current tab. In the UX-first model we removed the
 * "Trust this site" consent layer, so the ball is no longer a gatekeeper. It's
 * purely a passive progress surface + inline task re-prompt + session kill
 * switch. When no session is active on this tab, the ball doesn't render at all.
 *
 * For user-initiated task launch on an idle tab, the Cmd/Ctrl-K command palette
 * (separate content script) remains the entrypoint.
 */
export default function App() {
  const state = useBridgeState();
  const domain = useCurrentDomain();
  const tabId = useSenderTabId();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useHiddenPerDomain(domain);
  const rootRef = useRef<HTMLDivElement | null>(null);

  // Multi-session: the same domain can have several concurrent sessions (user tab
  // + BUA tab). Bind on (tabId, domain), not on domain alone.
  const activeSession = useMemo<ActiveSession | null>(() => {
    if (!state || !domain || tabId === null) return null;
    return state.activeSessions.find((s) => s.tabId === tabId && s.domain === domain) ?? null;
  }, [state, domain, tabId]);

  // Close the panel when the user clicks outside of it; Escape also closes.
  // Events are retargeted to the shadow host at the window level (shadow DOM
  // encapsulation), so `e.target` is the host — use `composedPath()` to see
  // the real path across the shadow boundary.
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
  if (!domain) return null;
  // The core UX-first invariant: no session on this tab → no ball. Users who
  // want to trigger a task on an idle tab use the Cmd/Ctrl-K command palette.
  if (!activeSession) return null;

  return (
    <div
      ref={rootRef}
      className="fixed top-1/2 right-3 z-[2147483646] -translate-y-1/2 font-sans"
      style={{ isolation: "isolate" }}
    >
      {open && (
        <Panel
          domain={domain}
          session={activeSession}
          onClose={() => setOpen(false)}
          onHide={() => {
            setHidden(true);
            setOpen(false);
          }}
        />
      )}
      <Ball onClick={() => setOpen((v) => !v)} open={open} />
    </div>
  );
}

function Ball({ onClick, open }: { onClick: () => void; open: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Aibuddy agent is active"
      aria-expanded={open}
      className="group relative flex size-11 items-center justify-center rounded-full bg-white/95 shadow-[0_0_0_4px_rgba(52,211,153,0.15)] ring-2 ring-emerald-400 backdrop-blur-sm transition hover:scale-105 hover:bg-white"
      style={{ boxShadow: "0 4px 12px rgba(0,0,0,0.12)" }}
    >
      <AibuddyMark />
      <span
        className="absolute -right-0.5 -bottom-0.5 size-2.5 animate-pulse rounded-full bg-emerald-500 ring-2 ring-white"
        aria-hidden
      />
    </button>
  );
}

function AibuddyMark() {
  // The aibuddy mark — two overlapping circles (solid + ring), matching the toolbar
  // icon and favicon. Inlined (not /aibuddy.svg) to avoid shadow-root path issues;
  // literal ink hex (not a token var) so it resolves inside the content-script shadow DOM.
  return (
    <svg viewBox="0 0 256 256" className="size-5" aria-hidden>
      <circle cx="96" cy="128" r="54" fill="#1c252e" />
      <circle cx="160" cy="128" r="54" fill="none" stroke="#1c252e" strokeWidth="13" />
    </svg>
  );
}

function Panel({
  domain,
  session,
  onClose,
  onHide,
}: {
  domain: string;
  session: ActiveSession;
  onClose: () => void;
  onHide: () => void;
}) {
  return (
    <div
      className="absolute top-1/2 right-14 w-[300px] -translate-y-1/2 rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-800 shadow-2xl"
      role="dialog"
      aria-label="Aibuddy"
    >
      <header className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <AibuddyMark />
          <span className="text-sm font-semibold">Aibuddy</span>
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

      <ActiveBlock domain={domain} session={session} />
      <TaskStatusStrip />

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

function ActiveBlock({ domain, session }: { domain: string; session: ActiveSession }) {
  const svc = useBridgeService();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-emerald-600 uppercase">
          <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden />
          Active
        </div>
        <span className="font-mono text-[10px] text-neutral-500">
          {session.actionCount} {session.actionCount === 1 ? "action" : "actions"}
        </span>
      </div>
      <DomainRow domain={domain} />
      <TaskPromptForm domain={domain} />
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

/**
 * Inline task prompt form. Used inside an active session to queue additional
 * work on the same tab. No approval step — the session is already live.
 */
function TaskPromptForm({ domain }: { domain: string }) {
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
        placeholder="Additional instruction for the agent on this page"
        className="w-full resize-none rounded border border-neutral-300 bg-white px-2 py-1.5 text-xs text-neutral-800 outline-none placeholder:text-neutral-400 focus:border-neutral-500"
      />
      <button
        type="button"
        onClick={() => void handleSubmit()}
        disabled={!prompt.trim() || pending}
        className="rounded-md bg-[#1c252e] px-3 py-2 text-xs font-medium text-white transition hover:bg-[#2b3947] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? (status ?? "Running…") : "Run"}
      </button>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {!error && status && !pending && <p className="text-xs text-emerald-600">{status}</p>}
    </div>
  );
}

function DomainRow({ domain }: { domain: string }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded border border-neutral-200 bg-neutral-50 px-2 py-1.5">
      <span className="truncate font-mono text-[11px] text-neutral-800">{domain}</span>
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
        console.warn("[aibuddy] getSenderTabId failed", err);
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
