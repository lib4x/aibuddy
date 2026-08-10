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
      // endSessionByTab fires a SessionEvent which background forwards to WS as
      // session_ended. We only need to handle the side-effects (detach debugger,
      // clean up BUA-owned tab) here.
      const ended = await deps.sessionManager.endSessionByTab(tabId, "user_stopped");
      if (ended) {
        await deps.detachDebugger(ended.tabId);
        // Close the BUA tab that hosted the session (only if it lives in the BUA
        // window — user-owned tabs must not be touched). The window auto-closes
        // when its last tab goes.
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
    async stopAllSessions() {
      // Nuclear option. endAllSessions fires per-session SessionEvents which
      // background forwards as individual session_ended WS messages. We additionally
      // emit `global_stop` so the server can short-circuit any in-flight requests
      // even before the per-session events arrive.
      const ended = await deps.sessionManager.endAllSessions("global_stop");
      for (const s of ended) {
        try {
          await deps.detachDebugger(s.tabId);
        } catch (err) {
          console.warn("[aibuddy] detachDebugger failed during stopAllSessions", { tabId: s.tabId }, err);
        }
        if (await deps.buaWindow.isBuaTab(s.tabId)) {
          try {
            await chrome.tabs.remove(s.tabId);
          } catch {
            // Tab already gone.
          }
        }
      }
      await deps.buaWindow.closeIfEmpty();
      currentWs?.sendEvent({ type: "global_stop", endedCount: ended.length });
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
    async getSenderTabId() {
      // Only meaningful in runtime-handler which can read `sender.tab.id`. Calling
      // this on the local service directly is a programmer error.
      throw new Error("getSenderTabId must be invoked via runtime protocol, not the local service");
    },
    async listBlocklist() {
      return await deps.sessionManager.listBlocklist();
    },
    async addToBlocklist(domain, note) {
      const entry = await deps.sessionManager.addToBlocklist(domain, note);
      // Blocklist addition must terminate any live sessions on the affected
      // domain BEFORE any in-flight actions resolve, so completions don't leak
      // past the blocklist decision. endAllSessionsForDomain fires SessionEvents
      // which forward as session_ended WS messages.
      const ended = await deps.sessionManager.endAllSessionsForDomain(domain, "domain_blocked");
      for (const s of ended) {
        try {
          await deps.detachDebugger(s.tabId);
        } catch (err) {
          console.warn("[aibuddy] detachDebugger failed during blocklist-add", { tabId: s.tabId }, err);
        }
        if (await deps.buaWindow.isBuaTab(s.tabId)) {
          try {
            await chrome.tabs.remove(s.tabId);
          } catch {
            // Tab already gone.
          }
        }
      }
      await deps.buaWindow.closeIfEmpty();
      notify();
      return entry;
    },
    async removeFromBlocklist(domain) {
      await deps.sessionManager.removeFromBlocklist(domain);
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
