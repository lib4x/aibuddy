import { useEffect, useMemo, useState } from "react";

import { DEFAULT_WEB_API_ORIGIN } from "../../bridge-config";
import { useBridgeService } from "../../context/bridge-context";
import type { BridgeService, BridgeState } from "../../contracts/bridge-service";
import { useAllowlist } from "../../hooks/use-allowlist";
import { useBridgeState } from "../../hooks/use-bridge-state";
import { useCurrentTab, type CurrentTab } from "../../hooks/use-current-tab";
import { useTaskEvents } from "../../hooks/use-task-events";
import type { TaskEvent } from "../../runtime-protocol";
import { DEFAULT_SESSION_TTL_MS, type ActiveSession } from "../../session-manager";

/**
 * Try to pair silently — fetch the pairing token directly from the web app using
 * the user's existing cookies (host_permissions bypass CORS for extension pages).
 * Returns `true` on success; `false` if the user isn't signed in (401) or the
 * fetch failed, in which case the caller opens the pair page as a fallback.
 */
async function trySilentPair(svc: BridgeService): Promise<boolean> {
  try {
    const res = await fetch(`${DEFAULT_WEB_API_ORIGIN}/api/browser-extension/pairing-token`, {
      credentials: "include",
    });
    if (!res.ok) return false;
    const body = (await res.json()) as { success: boolean; data?: { token: string; serverUrl: string } };
    if (!body.success || !body.data) return false;
    await svc.saveConfig({ serverUrl: body.data.serverUrl, pairingToken: body.data.token });
    return true;
  } catch {
    return false;
  }
}

export default function App() {
  const state = useBridgeState();
  const tab = useCurrentTab();

  return (
    <div className="flex min-h-[420px] w-[360px] flex-col gap-3 bg-neutral-950 p-4 text-sm text-neutral-100">
      <Header state={state} />
      <Body state={state} tab={tab} />
      <Footer />
    </div>
  );
}

function Header({ state }: { state: BridgeState | null }) {
  const kind = state?.wsState.kind ?? "disconnected";
  const label = labelForWsState(kind);
  const dotClass = dotClassFor(kind);
  return (
    <header className="flex items-center gap-3">
      <img src="/zapvol.svg" alt="" aria-hidden className="size-7 shrink-0" />
      <div className="flex min-w-0 flex-col gap-0.5">
        <h1 className="text-sm leading-tight font-semibold">Zapvol Browser Bridge</h1>
        <div className="flex items-center gap-1.5 text-[11px] text-neutral-400">
          <span className={`inline-block size-1.5 rounded-full ${dotClass}`} aria-hidden />
          <span>{label}</span>
        </div>
      </div>
    </header>
  );
}

function Body({ state, tab }: { state: BridgeState | null; tab: CurrentTab | null }) {
  if (state === null)
    return <div className="rounded border border-neutral-800 p-3 text-xs text-neutral-500">Loading…</div>;

  if (!state.hasConfig) return <NotConnectedPanel />;

  // Primary card: current site. Pick the session active on this tab if any, else show the trust toggle.
  return (
    <>
      <CurrentSiteCard state={state} tab={tab} />
      <TaskStatusStrip />
      {state.hasBuaWindow && <BuaWindowStrip />}
      {state.activeSessions.length > 0 && <OtherSessionsList state={state} currentTabId={tab?.tabId ?? null} />}
    </>
  );
}

/**
 * When the agent has opened tabs into its dedicated background window, expose a
 * one-click peek so the user can verify what's happening without digging through
 * Chrome's window list. Hide sends the window back out of the way.
 */
function BuaWindowStrip() {
  const svc = useBridgeService();
  return (
    <section className="flex items-center justify-between gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs">
      <div className="flex min-w-0 flex-col">
        <span className="font-semibold text-sky-200">Agent is working in a side window</span>
        <span className="text-[11px] text-sky-300/70">Hidden so it doesn't interrupt your main browser.</span>
      </div>
      <div className="flex shrink-0 gap-1.5">
        <button
          type="button"
          className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/20"
          onClick={() => void svc.showBuaWindow()}
        >
          Show
        </button>
        <button
          type="button"
          className="rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-300 hover:bg-neutral-800"
          onClick={() => void svc.hideBuaWindow()}
        >
          Hide
        </button>
      </div>
    </section>
  );
}

/**
 * Shows the most recent task event so users can peek at live progress from the
 * toolbar popup (same source of truth as the floating ball's strip and the sidepanel).
 */
function TaskStatusStrip() {
  const events = useTaskEvents();
  const last = events[events.length - 1] ?? null;
  if (!last) return null;
  const tone = taskEventTone(last);
  return (
    <div className={`flex items-center gap-2 rounded border px-2 py-1.5 text-[11px] ${tone.container}`}>
      <span className={`inline-block size-1.5 shrink-0 rounded-full ${tone.dot}`} aria-hidden />
      <span className="truncate">{describeTaskEvent(last)}</span>
    </div>
  );
}

function describeTaskEvent(e: TaskEvent): string {
  if (e.type === "task_started") return `Task started · ${e.taskId.slice(0, 8)}`;
  if (e.type === "task_milestone") {
    const base = `${e.actionType}${e.domain ? ` · ${e.domain}` : ""}`;
    return e.ok ? base : `${base} · ${e.message ?? "error"}`;
  }
  if (e.type === "task_completed") return `Task completed${e.summary ? ` · ${e.summary}` : ""}`;
  return `Task failed · ${e.error.code}${e.error.message ? `: ${e.error.message}` : ""}`;
}

function taskEventTone(e: TaskEvent): { container: string; dot: string } {
  if (e.type === "task_failed" || (e.type === "task_milestone" && !e.ok)) {
    return { container: "border-red-900 bg-red-950/40 text-red-300", dot: "bg-red-500" };
  }
  if (e.type === "task_completed") {
    return { container: "border-emerald-900 bg-emerald-950/40 text-emerald-300", dot: "bg-emerald-500" };
  }
  return { container: "border-amber-900 bg-amber-950/40 text-amber-300", dot: "bg-amber-400 animate-pulse" };
}

function NotConnectedPanel() {
  const svc = useBridgeService();
  const [pending, setPending] = useState(false);

  async function handleConnect() {
    setPending(true);
    try {
      const silent = await trySilentPair(svc);
      if (!silent) await svc.openPairPage();
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-neutral-800 bg-neutral-900 p-4 text-xs">
      <p className="text-sm font-medium">Not connected</p>
      <p className="text-neutral-400">
        Sign in to Zapvol and authorize this Chrome to let the agent act on your behalf.
      </p>
      <button
        type="button"
        className="rounded-md bg-pink-600 px-3 py-2.5 text-sm font-medium text-white transition hover:bg-pink-500 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={() => void handleConnect()}
        disabled={pending}
      >
        {pending ? "Connecting…" : "Connect Zapvol"}
      </button>
      <button
        type="button"
        className="self-start text-[10px] text-neutral-500 underline-offset-2 hover:text-neutral-400 hover:underline"
        onClick={() => browser.runtime.openOptionsPage()}
      >
        Advanced: manual setup
      </button>
    </section>
  );
}

function CurrentSiteCard({ state, tab }: { state: BridgeState; tab: CurrentTab | null }) {
  if (!tab) {
    return (
      <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 text-xs text-neutral-400">
        Reading current tab…
      </section>
    );
  }
  if (!tab.domain) {
    return (
      <section className="rounded-lg border border-neutral-800 bg-neutral-900 p-4 text-xs text-neutral-400">
        Zapvol can only act on http(s) pages. This tab isn't supported.
      </section>
    );
  }
  const activeOnThis = state.activeSessions.find((s) => s.domain === tab.domain && s.tabId === tab.tabId);
  if (activeOnThis) return <ActiveSessionCard tab={tab} session={activeOnThis} />;
  // tab.domain is narrowed to string above (early return for null)
  return <TrustSiteCard tab={{ ...tab, domain: tab.domain }} />;
}

function TrustSiteCard({ tab }: { tab: CurrentTab & { domain: string } }) {
  const svc = useBridgeService();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleApprove() {
    setPending(true);
    setError(null);
    try {
      await svc.approveCurrentTab(tab.tabId, tab.domain);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-neutral-800 bg-neutral-900 p-4">
      <SiteRow tab={tab} />
      <p className="text-xs text-neutral-400">
        Let Zapvol act on this page for the next {Math.round(DEFAULT_SESSION_TTL_MS / 60_000)} minutes. You can stop it
        any time.
      </p>
      <button
        type="button"
        className="rounded-md bg-pink-600 px-3 py-2.5 text-sm font-medium text-white transition hover:bg-pink-500 disabled:cursor-not-allowed disabled:opacity-60"
        onClick={handleApprove}
        disabled={pending}
      >
        {pending ? "Authorizing…" : `Trust ${tab.domain}`}
      </button>
      {error && <p className="text-xs text-red-400">{error}</p>}
    </section>
  );
}

function ActiveSessionCard({ tab, session }: { tab: CurrentTab; session: ActiveSession }) {
  const svc = useBridgeService();
  const remainingMs = useRemainingMs(session.expiresAt);
  const remainingLabel = formatRemaining(remainingMs);
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4">
      <div className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-emerald-400 uppercase">
        <span className="inline-block size-1.5 animate-pulse rounded-full bg-emerald-400" aria-hidden />
        Active on this site
      </div>
      <SiteRow tab={tab} />
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-neutral-300">
        <dt className="text-neutral-500">Expires in</dt>
        <dd className="font-mono">{remainingLabel}</dd>
        <dt className="text-neutral-500">Actions</dt>
        <dd>{session.actionCount}</dd>
      </dl>
      <button
        type="button"
        className="rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-300 transition hover:bg-red-500/20"
        onClick={() => {
          void svc.stopSession(session.tabId);
        }}
      >
        Stop now
      </button>
    </section>
  );
}

/**
 * Sessions other than the one bound to the current tab. With multi-session per
 * domain (user tab + BUA tab both on gmail), the current-tab session is
 * rendered as the primary card; every other tab's session shows up here.
 * Filtering by tabId (not domain) keeps sibling sessions visible.
 */
function OtherSessionsList({ state, currentTabId }: { state: BridgeState; currentTabId: number | null }) {
  const svc = useBridgeService();
  const others = useMemo(
    () => state.activeSessions.filter((s) => s.tabId !== currentTabId),
    [state.activeSessions, currentTabId],
  );
  if (others.length === 0) return null;
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-neutral-800 bg-neutral-900 p-3">
      <p className="text-[11px] font-semibold tracking-wide text-neutral-400 uppercase">Other active sessions</p>
      <ul className="flex flex-col gap-1">
        {others.map((s) => (
          <li key={s.tabId} className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-mono text-neutral-200">
              {s.domain}
              <span className="ml-1 text-[10px] text-neutral-500">· tab {s.tabId}</span>
            </span>
            <button
              type="button"
              className="shrink-0 rounded border border-neutral-700 px-1.5 py-0.5 text-[10px] text-neutral-300 hover:bg-neutral-800"
              onClick={() => {
                void svc.stopSession(s.tabId);
              }}
            >
              Stop
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SiteRow({ tab }: { tab: CurrentTab }) {
  return (
    <div className="flex items-center gap-2 rounded border border-neutral-800 bg-neutral-950 px-2 py-1.5">
      {tab.favIconUrl ? (
        <img src={tab.favIconUrl} alt="" aria-hidden className="size-4 shrink-0 rounded-sm" />
      ) : (
        <span className="inline-block size-4 shrink-0 rounded-sm bg-neutral-700" aria-hidden />
      )}
      <span className="truncate font-mono text-[11px] text-neutral-200">{tab.domain ?? tab.url}</span>
    </div>
  );
}

function Footer() {
  const { entries } = useAllowlist();
  const count = entries?.length ?? 0;
  return (
    <footer className="mt-auto flex items-center justify-between border-t border-neutral-800 pt-2 text-[10px] text-neutral-500">
      <span>
        v0.0.0 · {count} trusted {count === 1 ? "site" : "sites"}
      </span>
      <button
        type="button"
        className="underline-offset-2 hover:text-neutral-300 hover:underline"
        onClick={() => browser.runtime.openOptionsPage()}
      >
        Manage
      </button>
    </footer>
  );
}

function dotClassFor(kind: BridgeState["wsState"]["kind"]): string {
  if (kind === "connected") return "bg-emerald-400";
  if (kind === "reconnecting" || kind === "connecting" || kind === "handshaking") return "bg-amber-400";
  if (kind === "fatal") return "bg-red-500";
  return "bg-neutral-500";
}

function labelForWsState(kind: BridgeState["wsState"]["kind"]): string {
  switch (kind) {
    case "connected":
      return "Connected";
    case "connecting":
      return "Connecting…";
    case "handshaking":
      return "Handshaking…";
    case "reconnecting":
      return "Reconnecting…";
    case "fatal":
      return "Fatal";
    case "disconnected":
      return "Disconnected";
  }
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
