import type { SessionEndReason } from "@zapvol/common";

const BLOCKLIST_STORAGE_KEY = "blocklist";
const SESSIONS_STORAGE_KEY = "activeSessions";

/**
 * Serializes read-modify-write operations against both `activeSessions` and
 * `blocklist`. `chrome.storage.local` is async with no CAS; without serialization,
 * two concurrent mutations both read the old list and the later writer clobbers
 * the earlier write. The SW is single-threaded JS, so a promise chain is
 * sufficient: each task awaits the previous before reading. We swallow rejections
 * so a thrown task doesn't poison subsequent ones.
 */
let sessionWriteChain: Promise<unknown> = Promise.resolve();
function withSessionWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = sessionWriteChain.then(fn, fn);
  sessionWriteChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/**
 * Sessions are keyed by `tabId`, not `domain`. One domain can have multiple
 * concurrent sessions — e.g. the user has Gmail open in their main window
 * (session S1 on tab T1) while the agent runs its own Gmail session in the BUA
 * window (session S2 on tab T2). The two are isolated: agent actions against
 * T2 never touch T1, and the user's manual browsing of T1 never affects S2.
 *
 * In the UX-first model, sessions are bookkeeping for debugger-attach lifecycle
 * plus audit, NOT consent tokens. No TTL, no expiresAt, no user-approval step.
 * They're auto-created on first action and end on tab-close / idle / detach /
 * explicit stop.
 */

export type SessionEvent =
  | { type: "start"; session: ActiveSession }
  | { type: "end"; session: ActiveSession; reason: SessionEndReason };

const sessionEventListeners = new Set<(e: SessionEvent) => void>();

export function onSessionEvent(listener: (e: SessionEvent) => void): () => void {
  sessionEventListeners.add(listener);
  return () => sessionEventListeners.delete(listener);
}

function emitSessionEvent(event: SessionEvent): void {
  for (const l of sessionEventListeners) {
    try {
      l(event);
    } catch (err) {
      console.warn("[zapvol] session event listener threw", err);
    }
  }
}

export interface BlocklistEntry {
  domain: string;
  addedAt: number;
  /** Optional human-readable note ("payroll", "banking", "compliance"). Rendered in Options. */
  note?: string;
}

export interface ActiveSession {
  tabId: number;
  domain: string;
  startedAt: number;
  lastActionAt: number;
  actionCount: number;
}

export type ScopeCheck =
  | { allowed: true; session: ActiveSession; created: boolean }
  | { allowed: false; reason: "domain_blocked" | "session_not_found" };

export interface SessionManager {
  listBlocklist(): Promise<BlocklistEntry[]>;
  addToBlocklist(domain: string, note?: string): Promise<BlocklistEntry>;
  removeFromBlocklist(domain: string): Promise<void>;
  isDomainBlocked(domain: string): Promise<boolean>;

  listActiveSessions(): Promise<ActiveSession[]>;
  /** Look up the session bound to a specific tab. Primary accessor. */
  getSessionByTab(tabId: number): Promise<ActiveSession | null>;
  /** List every session for a domain (may be multiple — user tab + BUA tab). */
  listSessionsForDomain(domain: string): Promise<ActiveSession[]>;
  /**
   * Explicitly create (or replace) a session bound to `tabId`. Used by `open_tab`
   * which knows it just minted a new tab. For implicit-on-first-action semantics,
   * use `ensureSession` instead.
   */
  startSession(domain: string, tabId: number): Promise<ActiveSession>;
  /**
   * Idempotent create-or-reuse. If no session exists for `tabId`, create one and
   * return `{ created: true }`. If one exists, reuse it and silently update its
   * domain if the tab has navigated. Never throws on missing session; never
   * creates when the tab is on a blocked domain (caller must check first).
   */
  ensureSession(tabId: number, domain: string): Promise<{ session: ActiveSession; created: boolean }>;
  /** End one specific session by tabId. */
  endSessionByTab(tabId: number, reason: SessionEndReason): Promise<ActiveSession | null>;
  /** End every session on a domain (used by blocklist-add and by user "stop everything on this domain"). */
  endAllSessionsForDomain(domain: string, reason: SessionEndReason): Promise<ActiveSession[]>;
  /** Nuclear option: end every session everywhere (popup "Stop all"). */
  endAllSessions(reason: SessionEndReason): Promise<ActiveSession[]>;
  /** Record an action dispatch on `tabId`: bump actionCount + update lastActionAt. */
  recordAction(tabId: number): Promise<void>;

  /**
   * Pre-action check. Returns `domain_blocked` (terminal) or `session_not_found`
   * (when the tab has no session AND caller chose not to auto-create). Most
   * callers should use `ensureSession` directly; `checkScope` is for paths that
   * explicitly require an existing session.
   */
  checkScope(targetDomain: string, tabId: number): Promise<ScopeCheck>;
}

export function createSessionManager(): SessionManager {
  return {
    listBlocklist,
    addToBlocklist,
    removeFromBlocklist,
    isDomainBlocked,
    listActiveSessions,
    getSessionByTab,
    listSessionsForDomain,
    startSession,
    ensureSession,
    endSessionByTab,
    endAllSessionsForDomain,
    endAllSessions,
    recordAction,
    checkScope,
  };
}

async function listBlocklist(): Promise<BlocklistEntry[]> {
  const raw = await readKey<BlocklistEntry[]>(BLOCKLIST_STORAGE_KEY);
  return raw ?? [];
}

async function addToBlocklist(domain: string, note?: string): Promise<BlocklistEntry> {
  const normalized = normalizeDomain(domain);
  return withSessionWriteLock(async () => {
    const existing = await listBlocklist();
    const prior = existing.find((e) => e.domain === normalized);
    const entry: BlocklistEntry = {
      domain: normalized,
      addedAt: prior?.addedAt ?? Date.now(),
      note: note ?? prior?.note,
    };
    const filtered = existing.filter((e) => e.domain !== normalized);
    await writeKey(BLOCKLIST_STORAGE_KEY, [...filtered, entry]);
    return entry;
  });
}

async function removeFromBlocklist(domain: string): Promise<void> {
  const normalized = normalizeDomain(domain);
  await withSessionWriteLock(async () => {
    const existing = await listBlocklist();
    await writeKey(
      BLOCKLIST_STORAGE_KEY,
      existing.filter((e) => e.domain !== normalized),
    );
  });
}

async function isDomainBlocked(domain: string): Promise<boolean> {
  const normalized = normalizeDomain(domain);
  const list = await listBlocklist();
  return list.some((e) => e.domain === normalized);
}

async function listActiveSessions(): Promise<ActiveSession[]> {
  const raw = await readKey<ActiveSession[]>(SESSIONS_STORAGE_KEY);
  return raw ?? [];
}

async function getSessionByTab(tabId: number): Promise<ActiveSession | null> {
  const sessions = await listActiveSessions();
  return sessions.find((s) => s.tabId === tabId) ?? null;
}

async function listSessionsForDomain(domain: string): Promise<ActiveSession[]> {
  const normalized = normalizeDomain(domain);
  const sessions = await listActiveSessions();
  return sessions.filter((s) => s.domain === normalized);
}

async function startSession(domain: string, tabId: number): Promise<ActiveSession> {
  const normalized = normalizeDomain(domain);
  const now = Date.now();
  const session: ActiveSession = {
    tabId,
    domain: normalized,
    startedAt: now,
    lastActionAt: now,
    actionCount: 0,
  };
  await withSessionWriteLock(async () => {
    const sessions = await listActiveSessions();
    // Uniqueness is on tabId, not domain: a tab can only host one session at a
    // time, but multiple tabs can hold sessions for the same domain.
    const others = sessions.filter((s) => s.tabId !== tabId);
    await writeKey(SESSIONS_STORAGE_KEY, [...others, session]);
  });
  emitSessionEvent({ type: "start", session });
  return session;
}

async function ensureSession(
  tabId: number,
  domain: string,
): Promise<{ session: ActiveSession; created: boolean }> {
  const normalized = normalizeDomain(domain);
  const existing = await getSessionByTab(tabId);
  if (existing) {
    // Tab navigated to a different domain during the session — silently update
    // the stored domain. We don't fire start/end churn for same-tab navigation;
    // audit records every action with current URL, so the drift is visible there.
    if (existing.domain !== normalized) {
      await withSessionWriteLock(async () => {
        const sessions = await listActiveSessions();
        const next = sessions.map((s) => (s.tabId === tabId ? { ...s, domain: normalized } : s));
        await writeKey(SESSIONS_STORAGE_KEY, next);
      });
      return { session: { ...existing, domain: normalized }, created: false };
    }
    return { session: existing, created: false };
  }
  const created = await startSession(normalized, tabId);
  return { session: created, created: true };
}

async function endSessionByTab(tabId: number, reason: SessionEndReason): Promise<ActiveSession | null> {
  const ending = await withSessionWriteLock(async () => {
    const sessions = await listActiveSessions();
    const found = sessions.find((s) => s.tabId === tabId) ?? null;
    if (!found) return null;
    await writeKey(
      SESSIONS_STORAGE_KEY,
      sessions.filter((s) => s.tabId !== tabId),
    );
    return found;
  });
  if (!ending) return null;
  console.info("[zapvol] session ended", { domain: ending.domain, tabId, reason });
  emitSessionEvent({ type: "end", session: ending, reason });
  return ending;
}

async function endAllSessionsForDomain(domain: string, reason: SessionEndReason): Promise<ActiveSession[]> {
  const normalized = normalizeDomain(domain);
  const ending = await withSessionWriteLock(async () => {
    const sessions = await listActiveSessions();
    const found = sessions.filter((s) => s.domain === normalized);
    if (found.length === 0) return [];
    await writeKey(
      SESSIONS_STORAGE_KEY,
      sessions.filter((s) => s.domain !== normalized),
    );
    return found;
  });
  for (const s of ending) {
    console.info("[zapvol] session ended", { domain: s.domain, tabId: s.tabId, reason });
    emitSessionEvent({ type: "end", session: s, reason });
  }
  return ending;
}

async function endAllSessions(reason: SessionEndReason): Promise<ActiveSession[]> {
  const ending = await withSessionWriteLock(async () => {
    const sessions = await listActiveSessions();
    if (sessions.length === 0) return [];
    await writeKey(SESSIONS_STORAGE_KEY, []);
    return sessions;
  });
  for (const s of ending) {
    console.info("[zapvol] session ended", { domain: s.domain, tabId: s.tabId, reason });
    emitSessionEvent({ type: "end", session: s, reason });
  }
  return ending;
}

async function recordAction(tabId: number): Promise<void> {
  await withSessionWriteLock(async () => {
    const sessions = await listActiveSessions();
    const now = Date.now();
    const next = sessions.map((s) =>
      s.tabId === tabId ? { ...s, actionCount: s.actionCount + 1, lastActionAt: now } : s,
    );
    await writeKey(SESSIONS_STORAGE_KEY, next);
  });
}

async function checkScope(targetDomain: string, tabId: number): Promise<ScopeCheck> {
  const normalized = normalizeDomain(targetDomain);
  if (await isDomainBlocked(normalized)) return { allowed: false, reason: "domain_blocked" };
  const session = await getSessionByTab(tabId);
  if (!session) return { allowed: false, reason: "session_not_found" };
  return { allowed: true, session, created: false };
}

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase();
}

async function readKey<T>(key: string): Promise<T | null> {
  const result = await browser.storage.local.get(key);
  const value = result[key];
  return (value as T | undefined) ?? null;
}

async function writeKey<T>(key: string, value: T): Promise<void> {
  await browser.storage.local.set({ [key]: value });
}
