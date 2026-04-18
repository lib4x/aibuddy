import type { BrowserBridgeEvent } from "@zapvol/common";

import type { BridgeConfig } from "./bridge-config";
import type { BridgeState } from "./contracts/bridge-service";

const BRIDGE_REQUEST = "bridge_request" as const;
const BRIDGE_BROADCAST = "bridge_broadcast" as const;

/** Server→extension task lifecycle events surfaced to UI subscribers (sidepanel). */
export type TaskEvent = Extract<
  BrowserBridgeEvent,
  { type: "task_started" | "task_milestone" | "task_completed" | "task_failed" }
>;

export interface TriggerTaskInput {
  prompt: string;
  pageUrl: string;
  pageTitle: string;
  pageDomain: string;
  selection?: string;
  tabId?: number;
}

export type RuntimeRequest =
  | { kind: typeof BRIDGE_REQUEST; type: "get_state" }
  | { kind: typeof BRIDGE_REQUEST; type: "get_config" }
  | { kind: typeof BRIDGE_REQUEST; type: "save_config"; config: BridgeConfig }
  | { kind: typeof BRIDGE_REQUEST; type: "clear_config" }
  | { kind: typeof BRIDGE_REQUEST; type: "stop_session"; tabId: number }
  | { kind: typeof BRIDGE_REQUEST; type: "open_pair_page" }
  | { kind: typeof BRIDGE_REQUEST; type: "show_bua_window" }
  | { kind: typeof BRIDGE_REQUEST; type: "hide_bua_window" }
  | { kind: typeof BRIDGE_REQUEST; type: "list_session_history" }
  | { kind: typeof BRIDGE_REQUEST; type: "clear_session_history" }
  | { kind: typeof BRIDGE_REQUEST; type: "approve_current_tab"; tabId: number; domain: string; ttlMs?: number }
  | { kind: typeof BRIDGE_REQUEST; type: "approve_sender_tab"; domain: string; ttlMs?: number }
  | { kind: typeof BRIDGE_REQUEST; type: "get_sender_tab_id" }
  | { kind: typeof BRIDGE_REQUEST; type: "list_allowlist" }
  | { kind: typeof BRIDGE_REQUEST; type: "add_allowlist"; domain: string; ttlMs?: number }
  | { kind: typeof BRIDGE_REQUEST; type: "remove_allowlist"; domain: string }
  | { kind: typeof BRIDGE_REQUEST; type: "trigger_task"; input: TriggerTaskInput }
  | { kind: typeof BRIDGE_REQUEST; type: "list_task_events" };

export type RuntimeBroadcast =
  | { kind: typeof BRIDGE_BROADCAST; type: "bridge_state"; state: BridgeState }
  | { kind: typeof BRIDGE_BROADCAST; type: "task_event"; event: TaskEvent };

export const BRIDGE_REQUEST_KIND = BRIDGE_REQUEST;
export const BRIDGE_BROADCAST_KIND = BRIDGE_BROADCAST;

export function isBridgeRequest(msg: unknown): msg is RuntimeRequest {
  return isTagged(msg) && msg.kind === BRIDGE_REQUEST;
}

export function isBridgeBroadcast(msg: unknown): msg is RuntimeBroadcast {
  return isTagged(msg) && msg.kind === BRIDGE_BROADCAST;
}

function isTagged(msg: unknown): msg is { kind: unknown } {
  return typeof msg === "object" && msg !== null && "kind" in msg;
}
