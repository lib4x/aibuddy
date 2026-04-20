import type { BridgeService } from "./contracts/bridge-service";
import { BRIDGE_BROADCAST_KIND, isBridgeRequest, type RuntimeBroadcast, type RuntimeRequest } from "./runtime-protocol";

export function installRuntimeHandler(service: BridgeService): void {
  chrome.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    if (!isBridgeRequest(raw)) return false;
    void handleRequest(raw, service, sender)
      .then((result) => sendResponse(result))
      .catch((err: unknown) => {
        console.warn("[zapvol] runtime handler error", err);
        sendResponse({ error: err instanceof Error ? err.message : String(err) });
      });
    return true;
  });

  service.subscribeState((state) => {
    const msg: RuntimeBroadcast = { kind: BRIDGE_BROADCAST_KIND, type: "bridge_state", state };
    broadcast(msg);
  });

  service.subscribeTaskEvents((event) => {
    const msg: RuntimeBroadcast = { kind: BRIDGE_BROADCAST_KIND, type: "task_event", event };
    broadcast(msg);
  });
}

/**
 * Fan out a broadcast to every extension UI. `chrome.runtime.sendMessage` reaches
 * extension-page contexts (popup / options / sidepanel) but does NOT reach content
 * scripts — those must be addressed per-tab via `chrome.tabs.sendMessage`. The
 * floating ball is a content script, so without the tabs fan-out it wouldn't see
 * state updates until page refresh.
 */
function broadcast(msg: RuntimeBroadcast): void {
  void chrome.runtime.sendMessage(msg).catch(() => {
    // No extension UI listening — expected.
  });
  chrome.tabs.query({}, (tabs) => {
    for (const t of tabs) {
      if (typeof t.id !== "number") continue;
      chrome.tabs.sendMessage(t.id, msg).catch(() => {
        // Tab has no matching content script (chrome://, file://, etc.) — expected.
      });
    }
  });
}

async function handleRequest(
  req: RuntimeRequest,
  service: BridgeService,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> {
  switch (req.type) {
    case "get_state":
      return await service.getState();
    case "get_config":
      return await service.getConfig();
    case "save_config":
      return await service.saveConfig(req.config);
    case "clear_config":
      return await service.clearConfig();
    case "stop_session":
      return await service.stopSession(req.tabId);
    case "open_pair_page":
      return await service.openPairPage();
    case "show_bua_window":
      return await service.showBuaWindow();
    case "hide_bua_window":
      return await service.hideBuaWindow();
    case "list_session_history":
      return await service.listSessionHistory();
    case "clear_session_history":
      return await service.clearSessionHistory();
    case "approve_current_tab":
      return await service.approveCurrentTab(req.tabId, req.domain, req.ttlMs);
    case "approve_sender_tab": {
      // Content scripts can't read their own tabId; background resolves it from the sender.
      const tabId = sender.tab?.id;
      if (typeof tabId !== "number") {
        throw new Error("approve_sender_tab requires a tab-scoped sender");
      }
      return await service.approveCurrentTab(tabId, req.domain, req.ttlMs);
    }
    case "get_sender_tab_id": {
      const tabId = sender.tab?.id;
      if (typeof tabId !== "number") {
        throw new Error("get_sender_tab_id requires a tab-scoped sender");
      }
      return tabId;
    }
    case "list_allowlist":
      return await service.listAllowlist();
    case "add_allowlist":
      return await service.addToAllowlist(req.domain, req.ttlMs);
    case "remove_allowlist":
      return await service.removeFromAllowlist(req.domain);
    case "trigger_task": {
      // The caller (popup or content-script ball) invokes this in direct response to a click,
      // so we still have a user-gesture context here — open the sidepanel now while it's valid.
      // Post-WS-event opens (from server task_started) get rejected by Chrome without a gesture.
      const tabId = sender.tab?.id;
      if (typeof tabId === "number") {
        try {
          await chrome.sidePanel.open({ tabId });
        } catch (err) {
          console.warn("[zapvol] sidePanel.open rejected", err);
        }
      }
      return await service.triggerTask(req.input);
    }
    case "list_task_events":
      return await service.listTaskEvents();
  }
}
