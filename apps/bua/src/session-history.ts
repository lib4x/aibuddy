/**
 * Append-only session audit log. Every session start/end is recorded to
 * `chrome.storage.local` so the user can inspect past activity in Options ("on
 * what domains has the agent acted, when, and why did each session end?"). The
 * log is capped so it can't grow unbounded.
 *
 * We use a single event stream (start and end as separate entries) rather than
 * completed-session rows, because append-only makes it tamper-evident: a rogue
 * caller can only extend the log, not re-interpret past entries.
 */

import type { SessionEndReason } from "@zapvol/common";

import { onSessionEvent, type SessionEvent } from "./session-manager";

const HISTORY_STORAGE_KEY = "sessionHistory";
const MAX_ENTRIES = 1000;

export interface SessionHistoryEntry {
  kind: "start" | "end";
  timestamp: number;
  domain: string;
  tabId: number;
  /** end-only: why the session ended (expired / user_stopped / tab_closed / extension_reload). */
  reason?: SessionEndReason;
  /** end-only: how long the session lived, based on the session's grantedAt. */
  durationMs?: number;
  /** end-only: how many agent actions ran during the session. */
  actionCount?: number;
}

export interface SessionHistory {
  list(): Promise<SessionHistoryEntry[]>;
  clear(): Promise<void>;
}

export function createSessionHistory(): SessionHistory {
  return { list, clear };
}

/**
 * Wire the audit log to session-manager's event stream. Must be called exactly
 * once per service worker wake-up from `bootstrap()` — the listener lives in
 * memory and is lost on SW restart, so bootstrap always re-attaches.
 */
export function attachSessionHistory(): () => void {
  return onSessionEvent((e) => {
    void append(toEntry(e)).catch((err) => {
      console.warn("[zapvol] session history append failed", err);
    });
  });
}

function toEntry(e: SessionEvent): SessionHistoryEntry {
  const now = Date.now();
  if (e.type === "start") {
    return { kind: "start", timestamp: now, domain: e.session.domain, tabId: e.session.tabId };
  }
  return {
    kind: "end",
    timestamp: now,
    domain: e.session.domain,
    tabId: e.session.tabId,
    reason: e.reason,
    durationMs: Math.max(0, now - e.session.grantedAt),
    actionCount: e.session.actionCount,
  };
}

async function append(entry: SessionHistoryEntry): Promise<void> {
  const current = await list();
  const next = [...current, entry];
  // Keep the newest MAX_ENTRIES. Pruning from the start preserves recency.
  const trimmed = next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
  await writeKey(HISTORY_STORAGE_KEY, trimmed);
}

async function list(): Promise<SessionHistoryEntry[]> {
  const raw = await readKey<SessionHistoryEntry[]>(HISTORY_STORAGE_KEY);
  return raw ?? [];
}

async function clear(): Promise<void> {
  await browser.storage.local.remove(HISTORY_STORAGE_KEY);
}

async function readKey<T>(key: string): Promise<T | null> {
  const result = await browser.storage.local.get(key);
  const value = result[key];
  return (value as T | undefined) ?? null;
}

async function writeKey<T>(key: string, value: T): Promise<void> {
  await browser.storage.local.set({ [key]: value });
}
