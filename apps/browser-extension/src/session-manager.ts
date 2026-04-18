import type { SessionEndReason } from "@zapvol/common";

export const DEFAULT_SESSION_TTL_MS = 15 * 60 * 1000;
const ALLOWLIST_STORAGE_KEY = "allowlist";
const SESSIONS_STORAGE_KEY = "activeSessions";

/**
 * Sessions are keyed by `tabId`, not `domain`. One domain can have multiple
 * concurrent sessions — e.g. the user has Gmail open in their main window
 * (session S1 on tab T1) while the agent runs its own Gmail session in the BUA
 * window (session S2 on tab T2). The two are isolated: agent actions against
 * T2 never touch T1, and the user's manual browsing of T1 never consumes S2.
 *
 * Per-domain operations (stopSession on a whole domain, removeFromAllowlist)
 * fan out to every matching session.
 */

/**
 * Event bus so the audit-log module (and potentially others) can subscribe to
 * session lifecycle changes without this layer knowing about them. The listener
 * set lives in memory — consumers re-register from their own `bootstrap()`, so
 * service worker restarts are fine. Do NOT put session state in here.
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

export interface AllowlistEntry {
  domain: string;
  addedAt: number;
  defaultTtlMs: number;
}

export interface ActiveSession {
  domain: string;
  tabId: number;
  grantedAt: number;
  expiresAt: number;
  actionCount: number;
  /** Effective TTL (ms) for this session — used to roll expiresAt forward on each action. */
  ttlMs: number;
}

export type ScopeCheck =
  | { allowed: true; session: ActiveSession }
  | { allowed: false; reason: "scope_violation" | "session_expired" | "session_not_found" };

export interface SessionManager {
  listAllowlist(): Promise<AllowlistEntry[]>;
  addToAllowlist(domain: string, defaultTtlMs?: number): Promise<AllowlistEntry>;
  removeFromAllowlist(domain: string): Promise<void>;

  listActiveSessions(): Promise<ActiveSession[]>;
  /** Look up the session bound to a specific tab. Primary accessor. */
  getSessionByTab(tabId: number): Promise<ActiveSession | null>;
  /** List every session for a domain (may be multiple — user tab + BUA tab). */
  listSessionsForDomain(domain: string): Promise<ActiveSession[]>;
  /** Create (or replace) a session bound to `tabId`. tabId is the uniqueness key. */
  startSession(domain: string, tabId: number, ttlMs?: number): Promise<ActiveSession>;
  /** End one specific session by tabId. */
  endSessionByTab(tabId: number, reason: SessionEndReason): Promise<ActiveSession | null>;
  /** End every session on a domain (used by "Stop" on a domain and by removeFromAllowlist). */
  endAllSessionsForDomain(domain: string, reason: SessionEndReason): Promise<ActiveSession[]>;
  /** Roll forward TTL and bump action count for the session on `tabId`. */
  incrementActionCount(tabId: number): Promise<void>;

  checkScope(targetDomain: string, tabId: number, now?: number): Promise<ScopeCheck>;
}

export function createSessionManager(): SessionManager {
  return {
    listAllowlist,
    addToAllowlist,
    removeFromAllowlist,
    listActiveSessions,
    getSessionByTab,
    listSessionsForDomain,
    startSession,
    endSessionByTab,
    endAllSessionsForDomain,
    incrementActionCount,
    checkScope,
  };
}

async function listAllowlist(): Promise<AllowlistEntry[]> {
  const raw = await readKey<AllowlistEntry[]>(ALLOWLIST_STORAGE_KEY);
  return raw ?? [];
}

async function addToAllowlist(domain: string, defaultTtlMs?: number): Promise<AllowlistEntry> {
  const normalized = normalizeDomain(domain);
  const existing = await listAllowlist();
  const prior = existing.find((e) => e.domain === normalized);
  // Preserve prior TTL + addedAt when re-trusting so "one-click trust" stays idempotent.
  const entry: AllowlistEntry = {
    domain: normalized,
    addedAt: prior?.addedAt ?? Date.now(),
    defaultTtlMs: defaultTtlMs ?? prior?.defaultTtlMs ?? DEFAULT_SESSION_TTL_MS,
  };
  const filtered = existing.filter((e) => e.domain !== normalized);
  await writeKey(ALLOWLIST_STORAGE_KEY, [...filtered, entry]);
  return entry;
}

async function removeFromAllowlist(domain: string): Promise<void> {
  const normalized = normalizeDomain(domain);
  const existing = await listAllowlist();
  await writeKey(
    ALLOWLIST_STORAGE_KEY,
    existing.filter((e) => e.domain !== normalized),
  );
  await endAllSessionsForDomain(normalized, "user_stopped");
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

async function startSession(domain: string, tabId: number, ttlMs?: number): Promise<ActiveSession> {
  const normalized = normalizeDomain(domain);
  const allowlist = await listAllowlist();
  const entry = allowlist.find((e) => e.domain === normalized);
  if (!entry) {
    throw new Error(`domain ${normalized} is not in allowlist`);
  }
  const effectiveTtl = ttlMs ?? entry.defaultTtlMs;
  const now = Date.now();
  const session: ActiveSession = {
    domain: normalized,
    tabId,
    grantedAt: now,
    expiresAt: now + effectiveTtl,
    actionCount: 0,
    ttlMs: effectiveTtl,
  };
  const sessions = await listActiveSessions();
  // Uniqueness is on tabId, not domain: a tab can only host one session at a time,
  // but multiple tabs can hold sessions for the same domain.
  const others = sessions.filter((s) => s.tabId !== tabId);
  await writeKey(SESSIONS_STORAGE_KEY, [...others, session]);
  emitSessionEvent({ type: "start", session });
  return session;
}

async function endSessionByTab(tabId: number, reason: SessionEndReason): Promise<ActiveSession | null> {
  const sessions = await listActiveSessions();
  const ending = sessions.find((s) => s.tabId === tabId) ?? null;
  if (!ending) return null;
  await writeKey(
    SESSIONS_STORAGE_KEY,
    sessions.filter((s) => s.tabId !== tabId),
  );
  console.info("[zapvol] session ended", { domain: ending.domain, tabId, reason });
  emitSessionEvent({ type: "end", session: ending, reason });
  return ending;
}

async function endAllSessionsForDomain(domain: string, reason: SessionEndReason): Promise<ActiveSession[]> {
  const normalized = normalizeDomain(domain);
  const sessions = await listActiveSessions();
  const ending = sessions.filter((s) => s.domain === normalized);
  if (ending.length === 0) return [];
  await writeKey(
    SESSIONS_STORAGE_KEY,
    sessions.filter((s) => s.domain !== normalized),
  );
  for (const s of ending) {
    console.info("[zapvol] session ended", { domain: s.domain, tabId: s.tabId, reason });
    emitSessionEvent({ type: "end", session: s, reason });
  }
  return ending;
}

async function incrementActionCount(tabId: number): Promise<void> {
  const sessions = await listActiveSessions();
  const now = Date.now();
  const next = sessions.map((s) => {
    if (s.tabId !== tabId) return s;
    // Roll TTL forward: session stays alive at least `ttlMs` after the last action.
    // Handles sessions persisted before `ttlMs` was added — fall back to remaining time.
    const ttlMs = s.ttlMs ?? Math.max(s.expiresAt - s.grantedAt, 60_000);
    const rolledExpiresAt = Math.max(s.expiresAt, now + ttlMs);
    return { ...s, actionCount: s.actionCount + 1, expiresAt: rolledExpiresAt, ttlMs };
  });
  await writeKey(SESSIONS_STORAGE_KEY, next);
}

async function checkScope(targetDomain: string, tabId: number, now = Date.now()): Promise<ScopeCheck> {
  const normalized = normalizeDomain(targetDomain);
  // Look up by tab first — tabId is the primary key. Then verify the session's
  // domain matches what the caller claimed (guards against a stale or forged tabId).
  const session = await getSessionByTab(tabId);
  if (!session) return { allowed: false, reason: "session_not_found" };
  if (session.domain !== normalized) return { allowed: false, reason: "scope_violation" };
  if (session.expiresAt <= now) {
    await endSessionByTab(tabId, "expired");
    return { allowed: false, reason: "session_expired" };
  }
  return { allowed: true, session };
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
