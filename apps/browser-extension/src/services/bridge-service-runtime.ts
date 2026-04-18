import type { BridgeConfig } from "../bridge-config";
import type { BridgeService, BridgeState } from "../contracts/bridge-service";
import {
  BRIDGE_REQUEST_KIND,
  isBridgeBroadcast,
  type RuntimeRequest,
  type TaskEvent,
  type TriggerTaskInput,
} from "../runtime-protocol";
import type { SessionHistoryEntry } from "../session-history";
import type { ActiveSession, AllowlistEntry } from "../session-manager";

export function createRuntimeBridgeService(): BridgeService {
  return {
    async getState(): Promise<BridgeState> {
      return await send<BridgeState>({ kind: BRIDGE_REQUEST_KIND, type: "get_state" });
    },
    subscribeState(listener) {
      const handler = (msg: unknown) => {
        if (isBridgeBroadcast(msg) && msg.type === "bridge_state") listener(msg.state);
      };
      chrome.runtime.onMessage.addListener(handler);
      return () => chrome.runtime.onMessage.removeListener(handler);
    },
    async getConfig(): Promise<BridgeConfig | null> {
      return await send<BridgeConfig | null>({ kind: BRIDGE_REQUEST_KIND, type: "get_config" });
    },
    async saveConfig(config) {
      await send<void>({ kind: BRIDGE_REQUEST_KIND, type: "save_config", config });
    },
    async clearConfig() {
      await send<void>({ kind: BRIDGE_REQUEST_KIND, type: "clear_config" });
    },
    async stopSession(tabId) {
      await send<void>({ kind: BRIDGE_REQUEST_KIND, type: "stop_session", tabId });
    },
    async openPairPage() {
      await send<void>({ kind: BRIDGE_REQUEST_KIND, type: "open_pair_page" });
    },
    async showBuaWindow() {
      await send<void>({ kind: BRIDGE_REQUEST_KIND, type: "show_bua_window" });
    },
    async hideBuaWindow() {
      await send<void>({ kind: BRIDGE_REQUEST_KIND, type: "hide_bua_window" });
    },
    async listSessionHistory(): Promise<SessionHistoryEntry[]> {
      return await send<SessionHistoryEntry[]>({ kind: BRIDGE_REQUEST_KIND, type: "list_session_history" });
    },
    async clearSessionHistory() {
      await send<void>({ kind: BRIDGE_REQUEST_KIND, type: "clear_session_history" });
    },
    async approveCurrentTab(tabId, domain, ttlMs): Promise<ActiveSession> {
      return await send<ActiveSession>({
        kind: BRIDGE_REQUEST_KIND,
        type: "approve_current_tab",
        tabId,
        domain,
        ttlMs,
      });
    },
    async approveSenderTab(domain, ttlMs): Promise<ActiveSession> {
      return await send<ActiveSession>({
        kind: BRIDGE_REQUEST_KIND,
        type: "approve_sender_tab",
        domain,
        ttlMs,
      });
    },
    async getSenderTabId(): Promise<number> {
      return await send<number>({ kind: BRIDGE_REQUEST_KIND, type: "get_sender_tab_id" });
    },
    async listAllowlist(): Promise<AllowlistEntry[]> {
      return await send<AllowlistEntry[]>({ kind: BRIDGE_REQUEST_KIND, type: "list_allowlist" });
    },
    async addToAllowlist(domain, ttlMs): Promise<AllowlistEntry> {
      return await send<AllowlistEntry>({ kind: BRIDGE_REQUEST_KIND, type: "add_allowlist", domain, ttlMs });
    },
    async removeFromAllowlist(domain) {
      await send<void>({ kind: BRIDGE_REQUEST_KIND, type: "remove_allowlist", domain });
    },
    async triggerTask(input: TriggerTaskInput) {
      await send<void>({ kind: BRIDGE_REQUEST_KIND, type: "trigger_task", input });
    },
    async listTaskEvents(): Promise<TaskEvent[]> {
      return await send<TaskEvent[]>({ kind: BRIDGE_REQUEST_KIND, type: "list_task_events" });
    },
    subscribeTaskEvents(listener) {
      const handler = (msg: unknown) => {
        if (isBridgeBroadcast(msg) && msg.type === "task_event") listener(msg.event);
      };
      chrome.runtime.onMessage.addListener(handler);
      return () => chrome.runtime.onMessage.removeListener(handler);
    },
  };
}

async function send<T>(req: RuntimeRequest): Promise<T> {
  return (await chrome.runtime.sendMessage(req)) as T;
}
