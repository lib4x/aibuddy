import { useState } from "react";

import { DEFAULT_WEB_API_ORIGIN, type BridgeConfig } from "../../bridge-config";
import { useBridgeService } from "../../context/bridge-context";
import type { BridgeService, BridgeState } from "../../contracts/bridge-service";
import { useAllowlist } from "../../hooks/use-allowlist";
import { useBridgeConfig } from "../../hooks/use-bridge-config";
import { useBridgeState } from "../../hooks/use-bridge-state";
import { useSessionHistory } from "../../hooks/use-session-history";
import type { SessionHistoryEntry } from "../../session-history";
import { DEFAULT_SESSION_TTL_MS } from "../../session-manager";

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
  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col gap-8 p-8 text-sm">
      <header className="flex items-center gap-3">
        <img src="/zapvol.svg" alt="" aria-hidden className="size-10 shrink-0" />
        <div className="flex flex-col gap-0.5">
          <h1 className="text-lg leading-tight font-semibold">Zapvol Browser Bridge — Options</h1>
          <p className="text-xs text-gray-500">Manage the connection and which sites the agent is allowed to act on.</p>
        </div>
      </header>

      <ConnectionSection />
      <AllowlistSection />
      <SessionHistorySection />
    </div>
  );
}

function SessionHistorySection() {
  const { entries, loading, error, refresh, clear } = useSessionHistory();

  const rows = entries ? [...entries].reverse() : null;

  return (
    <SectionShell
      title="Session history"
      subtitle="Audit log of every session start and end. Retained locally — never leaves this browser. Capped at 1000 entries."
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void refresh()}
          className="rounded border border-gray-300 px-2 py-1 text-[11px] hover:bg-gray-50"
        >
          Refresh
        </button>
        <button
          type="button"
          onClick={() => {
            if (confirm("Clear session history? This cannot be undone.")) void clear();
          }}
          className="rounded border border-red-300 px-2 py-1 text-[11px] text-red-700 hover:bg-red-50"
        >
          Clear
        </button>
      </div>

      {loading ? (
        <p className="text-xs text-gray-500">Loading…</p>
      ) : rows && rows.length > 0 ? (
        <div className="overflow-hidden rounded border border-gray-200">
          <table className="w-full text-xs">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">When</th>
                <th className="px-3 py-2 text-left font-medium">Event</th>
                <th className="px-3 py-2 text-left font-medium">Domain</th>
                <th className="px-3 py-2 text-right font-medium">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((e, i) => (
                <HistoryRow key={`${e.timestamp}-${i}`} entry={e} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="rounded border border-dashed border-gray-300 p-4 text-center text-xs text-gray-400">
          No history yet. Entries appear here after the agent starts or ends a session.
        </div>
      )}

      {error ? <p className="text-xs text-red-600">{error}</p> : null}
    </SectionShell>
  );
}

function HistoryRow({ entry }: { entry: SessionHistoryEntry }) {
  const isStart = entry.kind === "start";
  const detail = isStart
    ? `tab ${entry.tabId}`
    : `${entry.reason ?? "—"} · ${formatDuration(entry.durationMs)} · ${entry.actionCount ?? 0} action${entry.actionCount === 1 ? "" : "s"}`;
  return (
    <tr>
      <td className="px-3 py-1.5 font-mono text-[11px] whitespace-nowrap text-gray-600">
        {new Date(entry.timestamp).toLocaleString()}
      </td>
      <td className="px-3 py-1.5">
        <span
          className={
            isStart
              ? "inline-block rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700"
              : "inline-block rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-700"
          }
        >
          {isStart ? "START" : "END"}
        </span>
      </td>
      <td className="truncate px-3 py-1.5 font-mono">{entry.domain}</td>
      <td className="px-3 py-1.5 text-right text-[11px] text-gray-600">{detail}</td>
    </tr>
  );
}

function formatDuration(ms: number | undefined): string {
  if (ms === undefined || ms <= 0) return "—";
  const totalSec = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  if (minutes === 0) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${(minutes % 60).toString().padStart(2, "0")}m`;
}

function ConnectionSection() {
  const { config, loading, clear, saving } = useBridgeConfig();
  const state = useBridgeState();
  const svc = useBridgeService();
  const [connecting, setConnecting] = useState(false);

  if (loading) return <SectionShell title="Connection">Loading…</SectionShell>;

  const wsKind = state?.wsState.kind ?? "disconnected";

  async function handleConnect() {
    setConnecting(true);
    try {
      const silent = await trySilentPair(svc);
      if (!silent) await svc.openPairPage();
    } finally {
      setConnecting(false);
    }
  }

  return (
    <SectionShell title="Connection">
      <StatusRow state={state} />
      <div className="flex items-center gap-2">
        {config ? (
          <>
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={connecting}
              className="rounded bg-pink-600 px-3 py-2 text-xs font-medium text-white hover:bg-pink-500 disabled:opacity-60"
            >
              {connecting ? "Re-pairing…" : "Re-pair"}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void clear()}
              className="rounded border border-gray-300 px-3 py-2 text-xs hover:bg-gray-50 disabled:opacity-50"
            >
              Disconnect
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => void handleConnect()}
            disabled={connecting}
            className="rounded bg-pink-600 px-3 py-2 text-xs font-medium text-white hover:bg-pink-500 disabled:opacity-60"
          >
            {connecting ? "Connecting…" : "Connect Zapvol"}
          </button>
        )}
      </div>
      {wsKind === "fatal" && (
        <p className="text-xs text-red-600">
          The server rejected this extension. Re-pair to refresh the token, or contact support if the issue persists.
        </p>
      )}
      <AdvancedConnection />
    </SectionShell>
  );
}

function StatusRow({ state }: { state: BridgeState | null }) {
  const kind = state?.wsState.kind ?? "disconnected";
  const label = labelForWsState(kind);
  const dotClass = dotClassFor(kind);
  return (
    <div className="flex items-center gap-2 rounded border border-gray-200 bg-gray-50 px-3 py-2 text-xs">
      <span className={`inline-block size-2 rounded-full ${dotClass}`} aria-hidden />
      <span className="font-medium">{label}</span>
      {state && "serverVersion" in state.wsState && (
        <span className="ml-auto font-mono text-[10px] text-gray-500">server {state.wsState.serverVersion}</span>
      )}
    </div>
  );
}

function AdvancedConnection() {
  const [open, setOpen] = useState(false);
  const { config, saving, error, save } = useBridgeConfig();
  const [serverUrl, setServerUrl] = useState("");
  const [pairingToken, setPairingToken] = useState("");
  const [dirty, setDirty] = useState(false);

  const currentServerUrl = dirty ? serverUrl : (config?.serverUrl ?? "");
  const currentPairingToken = dirty ? pairingToken : (config?.pairingToken ?? "");
  const canSave = currentServerUrl.length > 0 && currentPairingToken.length > 0 && !saving;

  return (
    <details
      className="mt-2 rounded border border-gray-200 text-xs"
      open={open}
      onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
    >
      <summary className="cursor-pointer px-3 py-2 text-gray-600 hover:bg-gray-50">Advanced · manual setup</summary>
      <div className="flex flex-col gap-3 border-t border-gray-200 p-3">
        <p className="text-[11px] text-gray-500">
          Prefer the Connect button above — this manual form is for debugging and custom deployments.
        </p>
        <div className="flex flex-col gap-1.5">
          <label className="font-medium text-gray-700" htmlFor="server-url">
            Server URL
          </label>
          <input
            id="server-url"
            type="url"
            placeholder="wss://zapvol.example.com/ws/browser"
            value={currentServerUrl}
            onChange={(e) => {
              setServerUrl(e.target.value);
              setDirty(true);
            }}
            className="rounded border border-gray-200 px-3 py-2 outline-none focus:border-gray-400"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="font-medium text-gray-700" htmlFor="pairing-token">
            Pairing token
          </label>
          <input
            id="pairing-token"
            type="text"
            placeholder="zapvol-browser_…"
            value={currentPairingToken}
            onChange={(e) => {
              setPairingToken(e.target.value);
              setDirty(true);
            }}
            className="rounded border border-gray-200 px-3 py-2 font-mono outline-none focus:border-gray-400"
          />
        </div>
        <div>
          <button
            type="button"
            disabled={!canSave}
            onClick={() => {
              const next: BridgeConfig = { serverUrl: currentServerUrl, pairingToken: currentPairingToken };
              void save(next).then(() => setDirty(false));
            }}
            className="rounded bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
        {error && <p className="text-red-600">{error}</p>}
      </div>
    </details>
  );
}

function AllowlistSection() {
  const { entries, loading, busy, error, add, remove } = useAllowlist();
  const [domain, setDomain] = useState("");
  const [ttlMinutes, setTtlMinutes] = useState(Math.round(DEFAULT_SESSION_TTL_MS / 60_000));

  const canAdd = domain.trim().length > 0 && !busy;

  return (
    <SectionShell
      title="Trusted sites"
      subtitle="The agent can only start a session on a site you have explicitly trusted. Each session has a TTL and must be re-approved after it expires. You can also trust a site with one click from the floating ball."
    >
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!canAdd) return;
          void add(domain.trim(), ttlMinutes * 60_000).then(() => setDomain(""));
        }}
      >
        <div className="flex flex-1 flex-col gap-1">
          <label className="text-xs font-medium text-gray-700" htmlFor="new-domain">
            Domain
          </label>
          <input
            id="new-domain"
            type="text"
            placeholder="mail.google.com"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            className="rounded border border-gray-200 px-3 py-2 font-mono text-xs outline-none focus:border-gray-400"
          />
        </div>
        <div className="flex w-32 flex-col gap-1">
          <label className="text-xs font-medium text-gray-700" htmlFor="new-ttl">
            TTL (min)
          </label>
          <input
            id="new-ttl"
            type="number"
            min={1}
            max={120}
            value={ttlMinutes}
            onChange={(e) => setTtlMinutes(Math.max(1, Math.min(120, Number(e.target.value) || 1)))}
            className="rounded border border-gray-200 px-3 py-2 text-xs outline-none focus:border-gray-400"
          />
        </div>
        <button
          type="submit"
          disabled={!canAdd}
          className="rounded bg-gray-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
        >
          Add
        </button>
      </form>

      {loading ? (
        <p className="text-xs text-gray-500">Loading…</p>
      ) : entries && entries.length > 0 ? (
        <ul className="divide-y divide-gray-100 rounded border border-gray-200">
          {entries.map((e) => (
            <li key={e.domain} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
              <div className="flex flex-col gap-0.5">
                <span className="font-mono">{e.domain}</span>
                <span className="text-[10px] text-gray-500">
                  default TTL {Math.round(e.defaultTtlMs / 60_000)} min · added {new Date(e.addedAt).toLocaleString()}
                </span>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  void remove(e.domain);
                }}
                className="rounded border border-gray-300 px-2 py-1 text-[10px] hover:bg-gray-50 disabled:opacity-50"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="rounded border border-dashed border-gray-300 p-4 text-center text-xs text-gray-400">
          No trusted sites yet. Open a site and use the floating ball to trust it.
        </div>
      )}

      {error ? <p className="text-xs text-red-600">{error}</p> : null}
    </SectionShell>
  );
}

function SectionShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        {subtitle ? <p className="text-xs text-gray-500">{subtitle}</p> : null}
      </div>
      {children}
    </section>
  );
}

function dotClassFor(kind: BridgeState["wsState"]["kind"]): string {
  if (kind === "connected") return "bg-emerald-500";
  if (kind === "reconnecting" || kind === "connecting" || kind === "handshaking") return "bg-amber-400";
  if (kind === "fatal") return "bg-red-500";
  return "bg-gray-400";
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
      return "Not connected";
  }
}
