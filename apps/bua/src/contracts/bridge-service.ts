import type { BridgeConfig } from "../bridge-config";
import type { TaskEvent, TriggerTaskInput } from "../runtime-protocol";
import type { SessionHistoryEntry } from "../session-history";
import type { ActiveSession, BlocklistEntry } from "../session-manager";
import type { WsClientState } from "../ws-client";

export type { ActiveSession, BlocklistEntry, SessionHistoryEntry };

export interface BridgeState {
  wsState: WsClientState;
  activeSessions: ActiveSession[];
  hasConfig: boolean;
  /** True when a BUA window is currently open. Popup renders a "Show BUA" button when set. */
  hasBuaWindow: boolean;
}

export interface BridgeService {
  getState(): Promise<BridgeState>;
  subscribeState(listener: (state: BridgeState) => void): () => void;

  getConfig(): Promise<BridgeConfig | null>;
  saveConfig(config: BridgeConfig): Promise<void>;
  clearConfig(): Promise<void>;

  /** Stop one specific session by its tab id. Also detaches the debugger. */
  stopSession(tabId: number): Promise<void>;
  /**
   * Popup "Stop all" — nuclear option. Ends every active session, detaches every
   * debugger attachment, fires a `global_stop` WS event so the server knows to
   * treat all in-flight requests as cancelled.
   */
  stopAllSessions(): Promise<void>;

  /**
   * Open the web app's extension-pair page in a new tab. Abstracts chrome.tabs.create
   * so UI components never touch chrome.* APIs directly.
   */
  openPairPage(): Promise<void>;

  /** Bring the BUA window (if any) to the foreground so the user can watch the agent work. */
  showBuaWindow(): Promise<void>;
  /** Minimize the BUA window back to the background. No-op if no BUA window exists. */
  hideBuaWindow(): Promise<void>;

  /** Return all recorded session start/end events (up to 1000, chronological). */
  listSessionHistory(): Promise<SessionHistoryEntry[]>;
  /** Wipe the audit log. Exposed to the user via an Options-page button. */
  clearSessionHistory(): Promise<void>;

  /**
   * Return the tabId of the calling context. Content scripts use this once on mount
   * to learn their own tabId so they can locally filter state broadcasts. Background
   * resolves via `sender.tab.id`; calling from the local service directly throws.
   */
  getSenderTabId(): Promise<number>;

  /**
   * Domain blocklist. Empty by default — BUA's UX-first posture allows any
   * non-blocked domain implicitly. Use the blocklist for explicit deny cases
   * (banking, payroll, compliance-sensitive tools). Adding a domain fans out
   * `endAllSessionsForDomain` to terminate any live session on that domain.
   */
  listBlocklist(): Promise<BlocklistEntry[]>;
  addToBlocklist(domain: string, note?: string): Promise<BlocklistEntry>;
  removeFromBlocklist(domain: string): Promise<void>;

  /** Fire a `user_task_trigger` event over WS to start a page-initiated task on the backend. */
  triggerTask(input: TriggerTaskInput): Promise<void>;

  /** Recent task events (in chronological order) cached by the background for this session. */
  listTaskEvents(): Promise<TaskEvent[]>;

  /** Subscribe to live task events pushed by the backend (task_started / task_milestone / …). */
  subscribeTaskEvents(listener: (event: TaskEvent) => void): () => void;
}
