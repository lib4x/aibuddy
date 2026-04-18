import { extensionPairMessageSchema, type ExtensionPairResponse } from "@zapvol/common";

import { dispatchAction } from "../action-dispatcher";
import { onBridgeConfigChanged, readBridgeConfig, writeBridgeConfig, type BridgeConfig } from "../bridge-config";
import { createBuaWindowManager } from "../bua-window-manager";
import { createDebuggerController } from "../debugger-controller";
import { installRuntimeHandler } from "../runtime-handler";
import { createLocalBridgeService } from "../services/bridge-service-local";
import { attachSessionHistory, createSessionHistory } from "../session-history";
import { createSessionManager } from "../session-manager";
import { createWsClient, type WsClient, type WsClientState } from "../ws-client";

const CLIENT_VERSION = "0.0.0";

export default defineBackground(() => {
  console.info("[zapvol] background worker started", new Date().toISOString());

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
        console.warn("[zapvol] pair message failed", err);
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
      console.info("[zapvol] no bridge config — waiting for Options");
      return;
    }
    startWsClient(config);
  }

  async function reconcileSessions(): Promise<void> {
    const sessions = await sessionManager.listActiveSessions();
    if (sessions.length === 0) return;
    for (const s of sessions) {
      const alive = await isSessionTabAlive(s.tabId, s.domain);
      if (alive) continue;
      await sessionManager.endSessionByTab(s.tabId, "tab_closed");
      console.info("[zapvol] reconcile: ended stale session", { domain: s.domain, tabId: s.tabId });
    }
    localService.notifyChanged();
  }

  async function isSessionTabAlive(tabId: number, domain: string): Promise<boolean> {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!tab.url) return false;
      const url = new URL(tab.url);
      return url.hostname.toLowerCase() === domain;
    } catch {
      return false;
    }
  }

  async function reconfigure(next: BridgeConfig | null): Promise<void> {
    wsClient?.stop();
    wsClient = null;
    localService.rebindWs(null);
    if (!next) {
      console.info("[zapvol] bridge config cleared");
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
        notifySessionStarted: (session) => {
          wsClient?.sendEvent({
            type: "session_started",
            domain: session.domain,
            tabId: session.tabId,
            expiresAt: session.expiresAt,
          });
          localService.notifyChanged();
        },
        notifySessionEnded: (domain, reason) => {
          wsClient?.sendEvent({ type: "session_ended", domain, reason });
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
    console.info("[zapvol] ws state", state);
  }

  async function handleTabClosed(tabId: number): Promise<void> {
    const match = await sessionManager.getSessionByTab(tabId);
    if (!match) {
      // Even for non-session tabs, if they were the last tab in the BUA window we
      // should clean up the window record.
      await buaWindow.closeIfEmpty();
      return;
    }
    await sessionManager.endSessionByTab(tabId, "tab_closed");
    await debuggerController.detach(tabId);
    wsClient?.sendEvent({ type: "session_ended", domain: match.domain, reason: "tab_closed" });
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

  async function handleDebuggerDetached(tabId: number, reason: string): Promise<void> {
    console.info("[zapvol] debugger detached", { tabId, reason });
    const match = await sessionManager.getSessionByTab(tabId);
    if (!match) return;
    await sessionManager.endSessionByTab(tabId, "user_stopped");
    wsClient?.sendEvent({ type: "session_ended", domain: match.domain, reason: "user_stopped" });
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
    // sender.origin / sender.url is whitelisted by Chrome per externally_connectable.matches,
    // so any call reaching us is already origin-verified. We only log for audit.
    console.info("[zapvol] pair request received", { origin: sender.origin ?? sender.url });
    const next: BridgeConfig = { serverUrl: parsed.data.serverUrl, pairingToken: parsed.data.token };
    await writeBridgeConfig(next);
    // writeBridgeConfig triggers `onBridgeConfigChanged`, which reconfigures WS asynchronously.
    return { ok: true };
  }
});
