import type { BrowserAction, BrowserBridgeError, BrowserBridgeErrorCode, SessionEndReason } from "@zapvol/common";

import type { BuaWindowManager } from "./bua-window-manager";
import { ElementNotFoundError, TimeoutError } from "./debugger-controller";
import type { DebuggerController } from "./debugger-controller";
import { DEFAULT_SESSION_TTL_MS } from "./session-manager";
import type { ActiveSession, SessionManager } from "./session-manager";

export type DispatchResult = { result: unknown } | { error: BrowserBridgeError };

export interface DispatcherDeps {
  sessionManager: SessionManager;
  debuggerController: DebuggerController;
  buaWindow: BuaWindowManager;
  /** Fire a WS event announcing a new session (called after open_tab auto-starts one). */
  notifySessionStarted(session: ActiveSession): void;
  /** Fire a WS event announcing a session end (called when open_tab replaces a prior session on the same domain). */
  notifySessionEnded(domain: string, reason: SessionEndReason): void;
}

export async function dispatchAction(action: BrowserAction, deps: DispatcherDeps): Promise<DispatchResult> {
  try {
    return await dispatchInner(action, deps);
  } catch (err) {
    return { error: mapError(err) };
  }
}

async function dispatchInner(action: BrowserAction, deps: DispatcherDeps): Promise<DispatchResult> {
  const { sessionManager, debuggerController, buaWindow } = deps;

  if (action.type === "get_tabs") {
    return { result: await listAllowlistTabs(sessionManager) };
  }

  if (action.type === "open_tab") {
    return await handleOpenTab(action, deps);
  }

  const resolved = await resolveTabAndDomain(action, sessionManager, buaWindow);
  if ("error" in resolved) return { error: resolved.error };
  const { tabId, domain } = resolved;

  const scope = await sessionManager.checkScope(domain, tabId);
  if (!scope.allowed) {
    // checkScope has already ended the session for us on TTL expiry — mirror the
    // cleanup we'd do on user stop: detach the debugger, dispose the BUA tab (if any),
    // and collapse the window if it's now empty. Without this, expired sessions would
    // leave orphan minimized tabs piling up in the BUA window.
    if (scope.reason === "session_expired") {
      await cleanupExpiredSession(tabId, domain, deps);
    }
    return { error: { code: scope.reason, message: `${scope.reason} for ${domain} on tab ${tabId}` } };
  }

  await ensureAttached(debuggerController, tabId);
  await sessionManager.incrementActionCount(tabId);

  const result = await executeAction(action, tabId, debuggerController);
  return { result };
}

/**
 * open_tab opens a new tab on an allowlisted domain and auto-creates a session
 * bound to it. By default the tab lands in a dedicated, minimized BUA window so
 * the user's main browser isn't disturbed. Callers may pass `focus=true` to open
 * the tab in the user's currently focused window (e.g. when the user explicitly
 * asked the agent to "show me this").
 *
 * If another session for the same domain already exists (e.g. on a user-owned tab),
 * we leave it alone and create a NEW independent session on the new BUA tab.
 * Sessions are keyed by tabId, so they coexist without interference.
 */
async function handleOpenTab(
  action: Extract<BrowserAction, { type: "open_tab" }>,
  deps: DispatcherDeps,
): Promise<DispatchResult> {
  const { sessionManager, buaWindow, notifySessionStarted } = deps;

  const domain = parseDomain(action.url);
  if (!domain) {
    return { error: { code: "invalid_action", message: `invalid URL: ${action.url}` } };
  }

  const allowlist = await sessionManager.listAllowlist();
  const entry = allowlist.find((e) => e.domain === domain);
  if (!entry) return { error: scopeError(domain) };

  const opened = action.focus ? await openTabFocused(action.url) : await buaWindow.openTab(action.url);
  const session = await sessionManager.startSession(domain, opened.tabId, entry.defaultTtlMs);
  notifySessionStarted(session);

  return { result: { tabId: opened.tabId, windowId: opened.windowId, domain, expiresAt: session.expiresAt } };
}

async function openTabFocused(url: string): Promise<{ tabId: number; windowId: number }> {
  const tab = await chrome.tabs.create({ url, active: true });
  if (typeof tab.id !== "number" || typeof tab.windowId !== "number") {
    throw new Error("chrome.tabs.create returned no tab/window id");
  }
  return { tabId: tab.id, windowId: tab.windowId };
}

async function cleanupExpiredSession(tabId: number, domain: string, deps: DispatcherDeps): Promise<void> {
  const { debuggerController, buaWindow, notifySessionEnded } = deps;
  await debuggerController.detach(tabId);
  notifySessionEnded(domain, "expired");
  if (await buaWindow.isBuaTab(tabId)) {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // Tab already gone.
    }
    await buaWindow.closeIfEmpty();
  }
}

type Resolved = { tabId: number; domain: string } | { error: BrowserBridgeError };

async function resolveTabAndDomain(
  action: Exclude<BrowserAction, { type: "get_tabs" | "open_tab" }>,
  sessionManager: SessionManager,
  buaWindow: BuaWindowManager,
): Promise<Resolved> {
  if (action.type === "navigate") {
    const domain = parseDomain(action.url);
    if (!domain) return { error: { code: "invalid_action", message: `invalid URL: ${action.url}` } };
    const tabId = action.tabId ?? (await findSessionTabId(sessionManager, buaWindow, domain));
    if (tabId === null) {
      return { error: { code: "session_not_found", message: `no active session for ${domain}` } };
    }
    return { tabId, domain };
  }

  if (action.type === "close_tab") {
    return resolveExistingTab(action.tabId);
  }

  const requestedTabId = "tabId" in action ? action.tabId : undefined;
  if (requestedTabId !== undefined) {
    return resolveExistingTab(requestedTabId);
  }

  // Fallback for actions that don't carry an explicit tabId. With multi-session
  // per domain, "first active session" would be arbitrary and could route the
  // action to the user's tab by accident. Prefer a BUA-owned session (agent's
  // own territory); only fall back to a user-owned session if no BUA session
  // exists and there's exactly one user-owned one to avoid ambiguity.
  const sessions = await sessionManager.listActiveSessions();
  if (sessions.length === 0) {
    return { error: { code: "session_not_found", message: "no active session" } };
  }
  const preferred = await pickPreferredSession(sessions, buaWindow);
  if (!preferred) {
    return {
      error: {
        code: "session_not_found",
        message: `ambiguous session — pass tabId explicitly (candidates: ${sessions.map((s) => `${s.domain}#${s.tabId}`).join(", ")})`,
      },
    };
  }
  return { tabId: preferred.tabId, domain: preferred.domain };
}

async function pickPreferredSession(
  sessions: readonly ActiveSession[],
  buaWindow: BuaWindowManager,
): Promise<ActiveSession | null> {
  // 1) Any BUA-owned session wins. Agent's own tabs are always safe targets.
  for (const s of sessions) {
    if (await buaWindow.isBuaTab(s.tabId)) return s;
  }
  // 2) Exactly one user-owned session: unambiguous, use it.
  if (sessions.length === 1) return sessions[0] ?? null;
  // 3) Multiple user-owned sessions: refuse to guess.
  return null;
}

async function resolveExistingTab(tabId: number): Promise<Resolved> {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url) return { error: { code: "tab_not_found", message: `tab ${tabId} has no URL` } };
    const domain = parseDomain(tab.url);
    if (!domain) return { error: { code: "tab_not_found", message: `tab ${tabId} URL is not HTTP(S)` } };
    return { tabId, domain };
  } catch {
    return { error: { code: "tab_not_found", message: `tab ${tabId} not found` } };
  }
}

/**
 * For `navigate` when the agent doesn't provide an explicit tabId: find a session
 * for the domain. With multiple sessions per domain now possible (user tab + BUA
 * tab), we prefer the BUA-owned session — the agent's own tabs are safe to act on,
 * while user-owned tabs should not receive implicit navigation.
 */
async function findSessionTabId(
  sessionManager: SessionManager,
  buaWindow: BuaWindowManager,
  domain: string,
): Promise<number | null> {
  const sessions = await sessionManager.listSessionsForDomain(domain);
  if (sessions.length === 0) return null;
  for (const s of sessions) {
    if (await buaWindow.isBuaTab(s.tabId)) return s.tabId;
  }
  // No BUA-owned session on this domain — fall back to the first (likely user-owned).
  return sessions[0]?.tabId ?? null;
}

async function listAllowlistTabs(
  sessionManager: SessionManager,
): Promise<Array<{ tabId: number; url: string; title: string; domain: string }>> {
  const allowlist = await sessionManager.listAllowlist();
  if (allowlist.length === 0) return [];
  const domains = new Set(allowlist.map((e) => e.domain));
  const tabs = await chrome.tabs.query({});
  return tabs
    .filter((t): t is chrome.tabs.Tab & { id: number; url: string } => typeof t.id === "number" && !!t.url)
    .map((t) => {
      const domain = parseDomain(t.url);
      return domain && domains.has(domain) ? { tabId: t.id, url: t.url, title: t.title ?? "", domain } : null;
    })
    .filter((x): x is { tabId: number; url: string; title: string; domain: string } => x !== null);
}

async function ensureAttached(debuggerController: DebuggerController, tabId: number): Promise<void> {
  if (debuggerController.isAttached(tabId)) return;
  try {
    await debuggerController.attach(tabId);
  } catch (err) {
    throw new DebuggerAttachError(err instanceof Error ? err.message : String(err));
  }
}

async function executeAction(
  action: Exclude<BrowserAction, { type: "get_tabs" | "open_tab" }>,
  tabId: number,
  ctl: DebuggerController,
): Promise<unknown> {
  switch (action.type) {
    case "navigate":
      await ctl.navigate(tabId, action.url);
      return { ok: true };
    case "click":
      await ctl.click(tabId, action.selector);
      return { ok: true };
    case "type":
      await ctl.type(tabId, action.selector, action.text);
      return { ok: true };
    case "press_key":
      await ctl.pressKey(tabId, action.key);
      return { ok: true };
    case "scroll":
      await ctl.scroll(tabId, action.direction, action.amount ?? 0);
      return { ok: true };
    case "screenshot":
      return await ctl.screenshot(tabId, action.fullPage ?? false);
    case "extract":
      return await ctl.extract(tabId, action.selector);
    case "wait_for":
      await ctl.waitFor(tabId, action.selector, action.timeoutMs ?? 0);
      return { ok: true };
    case "close_tab":
      await chrome.tabs.remove(tabId);
      return { ok: true };
  }
}

function parseDomain(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

function scopeError(domain: string): BrowserBridgeError {
  return { code: "scope_violation", message: `${domain} is not in the allowlist` };
}

function mapError(err: unknown): BrowserBridgeError {
  if (err instanceof ElementNotFoundError) {
    return { code: "element_not_found", message: err.message };
  }
  if (err instanceof TimeoutError) {
    return { code: "timeout", message: err.message };
  }
  if (err instanceof DebuggerAttachError) {
    return { code: "debugger_attach_failed", message: err.message };
  }
  const message = err instanceof Error ? err.message : String(err);
  const code: BrowserBridgeErrorCode = "internal_error";
  return { code, message };
}

class DebuggerAttachError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DebuggerAttachError";
  }
}

export { DEFAULT_SESSION_TTL_MS };
