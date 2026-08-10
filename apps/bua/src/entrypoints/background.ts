import { extensionPairMessageSchema, type ExtensionPairResponse, type SessionEndReason } from "@aibuddy/common";

import { dispatchAction } from "../action-dispatcher";
import { onBridgeConfigChanged, readBridgeConfig, writeBridgeConfig, type BridgeConfig } from "../bridge-config";
import { createBuaWindowManager } from "../bua-window-manager";
import { createDebuggerController } from "../debugger-controller";
import { attachIdleSessionGuard } from "../idle-session-guard";
import { installRuntimeHandler } from "../runtime-handler";
import { createLocalBridgeService } from "../services/bridge-service-local";
import { attachSessionHistory, createSessionHistory } from "../session-history";
import { createSessionManager, onSessionEvent } from "../session-manager";
import { createWsClient, type WsClient, type WsClientState } from "../ws-client";

const CLIENT_VERSION = "0.0.0";

export default defineBackground(() => {
  console.info("[aibuddy] background worker started", new Date().toISOString());

  const sessionManager = createSessionManager();
  const debuggerController = createDebuggerController();
  const buaWindow = createBuaWindowManager();
  const sessionHistory = createSessionHistory();
  // Must run every SW wake-up — session-manager's listener set is in-memory.
  attachSessionHistory();
  const localService = createLocalBridgeService({
    sessionManager,
    detachDebugger: (tabId) => debuggerController.detach(tabId),
    buaWindow,
    sessionHistory,
  });
  installRuntimeHandler(localService);

  let wsClient: WsClient | null = null;

  // WS forwarder for session lifecycle. Any path that calls `startSession` /
  // `endSessionByTab` / `endAllSessionsForDomain` / `endAllSessions` emits a
  // SessionEvent; we mirror each to the server over WS. Keeps the "who fires the
  // WS event" logic in one place instead of scattered across every call site.
  onSessionEvent((ev) => {
    if (!wsClient) return;
    if (ev.type === "start") {
      wsClient.sendEvent({
        type: "session_started",
        domain: ev.session.domain,
        tabId: ev.session.tabId,
        startedAt: ev.session.startedAt,
      });
    } else {
      wsClient.sendEvent({
        type: "session_ended",
        domain: ev.session.domain,
        tabId: ev.session.tabId,
        reason: ev.reason,
        actionCount: ev.session.actionCount,
      });
    }
  });

  // User-presence guard: revoke all sessions when the user walks away (idle 30m)
  // or locks the screen. Reuses handleSessionCleanup so audit log + WS event
  // shape stay consistent regardless of trigger.
  attachIdleSessionGuard({
    sessionManager,
    endSessionWithCleanup: handleSessionCleanup,
  });

  void bootstrap();

  onBridgeConfigChanged((next) => {
    void reconfigure(next);
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    void handleTabClosed(tabId);
  });

  chrome.windows.onRemoved.addListener((windowId) => {
    void handleWindowClosed(windowId);
  });

  chrome.debugger.onDetach.addListener((source, reason) => {
    if (source.tabId !== undefined) {
      void handleDebuggerDetached(source.tabId, reason);
    }
  });

  // Pairing handoff from the Web App (origin whitelisted in
  // wxt.config.ts → externally_connectable.matches). Validate strictly — this is
  // the single external ingress into the extension.
  chrome.runtime.onMessageExternal.addListener((rawMessage, sender, sendResponse) => {
    void handlePairMessage(rawMessage, sender)
      .then((response) => sendResponse(response))
      .catch((err) => {
        console.warn("[aibuddy] pair message failed", err);
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      });
    return true; // keep the message port open for async sendResponse
  });

  async function bootstrap(): Promise<void> {
    // Service workers die after ~5min idle. On wake, replay any tab-close events
    // that fired while we were gone by reconciling stored sessions against live tabs.
    await reconcileSessions();
    const config = await readBridgeConfig();
    if (!config) {
      console.info("[aibuddy] no bridge config — waiting for Options");
      return;
    }
    startWsClient(config);
  }

  async function reconcileSessions(): Promise<void> {
    const sessions = await sessionManager.listActiveSessions();
    if (sessions.length === 0) return;
    for (const s of sessions) {
      const alive = await isSessionTabAlive(s.tabId);
      if (alive) continue;
      await sessionManager.endSessionByTab(s.tabId, "tab_closed");
      console.info("[aibuddy] reconcile: ended stale session", { domain: s.domain, tabId: s.tabId });
    }
    localService.notifyChanged();
  }

  async function isSessionTabAlive(tabId: number): Promise<boolean> {
    try {
      const tab = await chrome.tabs.get(tabId);
      return !!tab.url;
    } catch {
      return false;
    }
  }

  async function reconfigure(next: BridgeConfig | null): Promise<void> {
    wsClient?.stop();
    wsClient = null;
    localService.rebindWs(null);
    if (!next) {
      console.info("[aibuddy] bridge config cleared");
      return;
    }
    startWsClient(next);
  }

  function startWsClient(config: BridgeConfig): void {
    const client = createWsClient({
      serverUrl: config.serverUrl,
      pairingToken: config.pairingToken,
      clientVersion: CLIENT_VERSION,
    });
    client.setRequestHandler((request) =>
      dispatchAction(request.action, {
        sessionManager,
        debuggerController,
        buaWindow,
        notifyDomainBlocked: (domain, attemptedAction, tabId) => {
          wsClient?.sendEvent({ type: "domain_blocked", domain, attemptedAction, tabId });
          localService.notifyChanged();
        },
      }),
    );
    client.onStateChange(logStateChange);
    client.onEvent((event) => {
      if (
        event.type === "task_started" ||
        event.type === "task_milestone" ||
        event.type === "task_completed" ||
        event.type === "task_failed"
      ) {
        localService.recordTaskEvent(event);
      }
      // Sidepanel is opened by the `trigger_task` runtime handler at user-click time,
      // where Chrome still honors the gesture. Opening from WS events here is silently
      // rejected by Chrome ("sidePanel.open must follow a user interaction").
    });
    client.start();
    wsClient = client;
    localService.rebindWs(client);
  }

  function logStateChange(state: WsClientState): void {
    console.info("[aibuddy] ws state", state);
  }

  async function handleTabClosed(tabId: number): Promise<void> {
    const match = await sessionManager.getSessionByTab(tabId);
    if (!match) {
      // Even for non-session tabs, if they were the last tab in the BUA window we
      // should clean up the window record.
      await buaWindow.closeIfEmpty();
      return;
    }
    // endSessionByTab fires SessionEvent → onSessionEvent subscriber forwards
    // session_ended over WS. tab_closed is a separate WS event; send it here.
    await sessionManager.endSessionByTab(tabId, "tab_closed");
    await debuggerController.detach(tabId);
    wsClient?.sendEvent({ type: "tab_closed", tabId });
    await buaWindow.closeIfEmpty();
    localService.notifyChanged();
  }

  /**
   * If the user manually closes the BUA window (or Chrome restarts), `chrome.tabs.onRemoved`
   * fires for each tab first — handleTabClosed already ends those sessions. We just need to
   * forget the stored window id so the next open_tab starts fresh.
   */
  async function handleWindowClosed(windowId: number): Promise<void> {
    const stored = await buaWindow.getWindowId();
    if (stored === windowId) {
      await buaWindow.forget();
      localService.notifyChanged();
    }
  }

  /**
   * Unified cleanup for session termination paths that go through the idle
   * guard (system_idle / screen_locked). Ends the session (fires SessionEvent
   * → WS session_ended), detaches the debugger, removes the tab if it was
   * BUA-owned, and collapses the BUA window if empty.
   */
  async function handleSessionCleanup(tabId: number, reason: SessionEndReason): Promise<void> {
    const ended = await sessionManager.endSessionByTab(tabId, reason);
    if (!ended) return;
    await debuggerController.detach(tabId);
    if (await buaWindow.isBuaTab(tabId)) {
      try {
        await chrome.tabs.remove(tabId);
      } catch {
        // Tab already gone.
      }
    }
    await buaWindow.closeIfEmpty();
    localService.notifyChanged();
  }

  /**
   * Chrome yellow-bar Cancel → `chrome.debugger.onDetach` fires. Chrome has
   * already detached its side; we must (1) clear the extension's in-memory
   * `attached: Set<number>` so a follow-on attach attempt isn't an early no-op
   * (root cause of the pre-refactor "actions silently hang after cancel" bug),
   * and (2) end the session + fan out the audit/WS notification.
   */
  async function handleDebuggerDetached(tabId: number, reason: string): Promise<void> {
    console.info("[aibuddy] debugger detached", { tabId, reason });
    // Clear in-memory attached state FIRST — sessionManager.endSessionByTab also
    // fires SessionEvent which can trigger downstream work; any of it that
    // re-attaches the tab must see a clean set.
    await debuggerController.detach(tabId);
    const match = await sessionManager.getSessionByTab(tabId);
    if (!match) return;
    await sessionManager.endSessionByTab(tabId, "user_stopped");
    localService.notifyChanged();
  }

  async function handlePairMessage(
    rawMessage: unknown,
    sender: chrome.runtime.MessageSender,
  ): Promise<ExtensionPairResponse> {
    const parsed = extensionPairMessageSchema.safeParse(rawMessage);
    if (!parsed.success) {
      return { ok: false, error: `invalid pair message: ${parsed.error.issues.map((i) => i.message).join("; ")}` };
    }
    // Defense against XSS on the trusted web origin: even though `externally_connectable.matches`
    // verifies the sender is the web app, a script-injected attacker on that origin could smuggle
    // an arbitrary `serverUrl` (e.g. wss://attacker.example/) through the pair message. The schema
    // only validates the protocol prefix; here we additionally constrain the hostname so the WS
    // target cannot diverge from the apex domain that Chrome certified the sender came from.
    if (!isPairServerUrlAllowed(parsed.data.serverUrl, sender.origin)) {
      console.warn("[aibuddy] pair rejected: serverUrl not allowed for sender", {
        origin: sender.origin,
        serverUrl: parsed.data.serverUrl,
      });
      return { ok: false, error: "serverUrl is not in the allowlist for this sender origin" };
    }
    console.info("[aibuddy] pair request received", { origin: sender.origin ?? sender.url });
    const next: BridgeConfig = { serverUrl: parsed.data.serverUrl, pairingToken: parsed.data.token };
    await writeBridgeConfig(next);
    // writeBridgeConfig triggers `onBridgeConfigChanged`, which reconfigures WS asynchronously.
    return { ok: true };
  }
});

/**
 * Pair-message serverUrl policy. The web app and the WS server are typically on the same apex
 * domain (or both on localhost during dev). Strict apex-match catches the XSS-on-trusted-origin
 * threat without forcing the extension to ship a hardcoded server URL list per environment.
 *
 * Allowed:
 * - localhost / 127.0.0.1 sender → ws to localhost or 127.0.0.1 (any port, dev convenience)
 * - any *.aibuddy.day sender → ws to any *.aibuddy.day host (prod & staging; subdomain-flexible)
 *
 * Rejected: cross-apex (sender app.aibuddy.day cannot pair to wss://attacker.com).
 */
function isPairServerUrlAllowed(serverUrl: string, senderOrigin: string | undefined): boolean {
  if (!senderOrigin) return false;
  let serverHost: string;
  let senderHost: string;
  try {
    serverHost = new URL(serverUrl).hostname.toLowerCase();
    senderHost = new URL(senderOrigin).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (!serverHost || !senderHost) return false;

  const isLocal = (h: string): boolean => h === "localhost" || h === "127.0.0.1";
  if (isLocal(senderHost)) return isLocal(serverHost);

  // Apex match: split on "." and compare last two labels. `aibuddy.day` matches itself plus
  // `app.aibuddy.day`, `ws.aibuddy.day`, etc. Refuses `aibuddy.day.attacker.com` because its
  // apex would be `attacker.com`, not `aibuddy.day`.
  const apex = (h: string): string => {
    const parts = h.split(".");
    return parts.length >= 2 ? parts.slice(-2).join(".") : h;
  };
  return apex(senderHost) === apex(serverHost);
}
