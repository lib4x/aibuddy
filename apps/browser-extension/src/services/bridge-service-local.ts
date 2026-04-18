import { clearBridgeConfig, DEFAULT_WEB_PAIR_URL, readBridgeConfig, writeBridgeConfig } from "../bridge-config";
import type { BuaWindowManager } from "../bua-window-manager";
import type { BridgeService, BridgeState } from "../contracts/bridge-service";
import type { TaskEvent, TriggerTaskInput } from "../runtime-protocol";
import type { SessionHistory } from "../session-history";
import type { SessionManager } from "../session-manager";
import type { WsClient, WsClientState } from "../ws-client";

const MAX_TASK_EVENTS = 50;

export interface LocalBridgeDeps {
  sessionManager: SessionManager;
  detachDebugger: (tabId: number) => Promise<void>;
  buaWindow: BuaWindowManager;
  sessionHistory: SessionHistory;
}

export interface LocalBridgeService extends BridgeService {
  rebindWs(ws: WsClient | null): void;
  notifyChanged(): void;
  /** Called by background when a server→ext task event is received (routed here by ws-client.onEvent). */
  recordTaskEvent(event: TaskEvent): void;
}

export function createLocalBridgeService(deps: LocalBridgeDeps): LocalBridgeService {
  const listeners = new Set<(state: BridgeState) => void>();
  const taskEventListeners = new Set<(event: TaskEvent) => void>();
  const taskEventHistory: TaskEvent[] = [];
  let currentWs: WsClient | null = null;
  let wsUnsub: (() => void) | null = null;

  async function computeState(): Promise<BridgeState> {
    const wsState: WsClientState = currentWs?.getState() ?? { kind: "disconnected" };
    const [activeSessions, config, buaWindowId] = await Promise.all([
      deps.sessionManager.listActiveSessions(),
      readBridgeConfig(),
      deps.buaWindow.getWindowId(),
    ]);
    return { wsState, activeSessions, hasConfig: config !== null, hasBuaWindow: buaWindowId !== null };
  }

  function notify(): void {
    void computeState().then((state) => {
      for (const l of listeners) l(state);
    });
  }

  return {
    async getState() {
      return await computeState();
    },
    subscribeState(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async getConfig() {
      return await readBridgeConfig();
    },
    async saveConfig(config) {
      await writeBridgeConfig(config);
      notify();
    },
    async clearConfig() {
      await clearBridgeConfig();
      notify();
    },
    async stopSession(tabId) {
      const ended = await deps.sessionManager.endSessionByTab(tabId, "user_stopped");
      if (ended) {
        await deps.detachDebugger(ended.tabId);
        currentWs?.sendEvent({ type: "session_ended", domain: ended.domain, reason: "user_stopped" });
        // Close the BUA tab that hosted the session (only if it lives in the BUA window —
        // user-owned tabs must not be touched). The window auto-closes when its last tab goes.
        if (await deps.buaWindow.isBuaTab(ended.tabId)) {
          try {
            await chrome.tabs.remove(ended.tabId);
          } catch {
            // Tab already gone — safe to ignore.
          }
        }
        await deps.buaWindow.closeIfEmpty();
      }
      notify();
    },
    async openPairPage() {
      const url = new URL(DEFAULT_WEB_PAIR_URL);
      url.searchParams.set("ext", chrome.runtime.id);
      await chrome.tabs.create({ url: url.toString() });
    },
    async showBuaWindow() {
      await deps.buaWindow.show();
    },
    async hideBuaWindow() {
      await deps.buaWindow.hide();
    },
    async listSessionHistory() {
      return await deps.sessionHistory.list();
    },
    async clearSessionHistory() {
      await deps.sessionHistory.clear();
    },
    async approveCurrentTab(tabId, domain, ttlMs) {
      // addToAllowlist is idempotent at the session-manager layer (duplicate-safe).
      const entry = await deps.sessionManager.addToAllowlist(domain, ttlMs);
      const session = await deps.sessionManager.startSession(domain, tabId, ttlMs ?? entry.defaultTtlMs);
      currentWs?.sendEvent({
        type: "session_started",
        domain,
        tabId,
        expiresAt: session.expiresAt,
      });
      notify();
      return session;
    },
    async approveSenderTab() {
      // Only meaningful in runtime-handler which can read `sender.tab.id`. Calling this
      // on the local service directly is a programmer error.
      throw new Error("approveSenderTab must be invoked via runtime protocol, not the local service");
    },
    async getSenderTabId() {
      // Same pattern as approveSenderTab — only the runtime handler has the sender.
      throw new Error("getSenderTabId must be invoked via runtime protocol, not the local service");
    },
    async listAllowlist() {
      return await deps.sessionManager.listAllowlist();
    },
    async addToAllowlist(domain, ttlMs) {
      const entry = await deps.sessionManager.addToAllowlist(domain, ttlMs);
      notify();
      return entry;
    },
    async removeFromAllowlist(domain) {
      await deps.sessionManager.removeFromAllowlist(domain);
      notify();
    },
    async triggerTask(input: TriggerTaskInput) {
      if (!currentWs) {
        throw new Error("extension is not connected to the server");
      }
      currentWs.sendEvent({
        type: "user_task_trigger",
        prompt: input.prompt,
        pageUrl: input.pageUrl,
        pageTitle: input.pageTitle,
        pageDomain: input.pageDomain,
        selection: input.selection,
        tabId: input.tabId,
      });
    },
    async listTaskEvents() {
      return [...taskEventHistory];
    },
    subscribeTaskEvents(listener) {
      taskEventListeners.add(listener);
      return () => {
        taskEventListeners.delete(listener);
      };
    },
    rebindWs(ws) {
      wsUnsub?.();
      wsUnsub = null;
      currentWs = ws;
      if (ws) {
        wsUnsub = ws.onStateChange(() => notify());
      }
      notify();
    },
    notifyChanged() {
      notify();
    },
    recordTaskEvent(event) {
      taskEventHistory.push(event);
      if (taskEventHistory.length > MAX_TASK_EVENTS) {
        taskEventHistory.splice(0, taskEventHistory.length - MAX_TASK_EVENTS);
      }
      for (const l of taskEventListeners) l(event);
    },
  };
}
