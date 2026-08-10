/**
 * User-presence-driven session revocation.
 *
 * In the UX-first model sessions don't time out — they end on explicit signals
 * (tab close, Stop, debugger-bar Cancel, blocklist-add) or on user-presence
 * signals. This guard is the user-presence path: when the user walks away (OS
 * idle for N minutes) or locks the screen, we end every active session
 * defensively rather than letting the agent keep operating unattended.
 *
 * Policy:
 *   - `locked`  → revoke all sessions immediately as `screen_locked`. The user
 *                 has actively secured the machine; ongoing agent control would
 *                 be running under a different trust context than when the
 *                 session was started.
 *   - `idle`    → revoke all sessions as `system_idle` after IDLE_DETECTION_SECONDS
 *                 of no input. Soft signal; 30 min is generous — adjust if users
 *                 complain about aggressive revocation during legitimate
 *                 long-running tasks.
 *   - `active`  → no-op. Sessions only end when explicitly revoked or when a
 *                 user-away signal says to.
 *
 * The two reasons are kept distinct in the audit log because the security
 * postures differ: `screen_locked` is an explicit user action ("I'm gone"),
 * `system_idle` is inference from absent input ("might be gone"). UI / oncall /
 * downstream policy may want to treat them differently.
 *
 * The guard delegates to `background.ts`'s `handleSessionCleanup` so idle/locked
 * termination shares the same side effects as other termination paths (end
 * session via sessionManager, detach debugger, close any BUA tab, collapse the
 * BUA window if empty, refresh UI).
 */

import type { SessionEndReason } from "@aibuddy/common";

import type { SessionManager } from "./session-manager";

const IDLE_DETECTION_SECONDS = 30 * 60;

export interface IdleSessionGuardDeps {
  sessionManager: SessionManager;
  /**
   * Reused from background's handleSessionExpired — same cleanup, different
   * trigger. Reason is forwarded so the audit log + WS event reflect the actual
   * cause (system_idle vs screen_locked vs the default expired path).
   */
  endSessionWithCleanup: (tabId: number, reason: SessionEndReason) => Promise<void>;
}

export function attachIdleSessionGuard(deps: IdleSessionGuardDeps): () => void {
  chrome.idle.setDetectionInterval(IDLE_DETECTION_SECONDS);

  // Use the literal union instead of chrome.idle.IdleState — duplicate chrome
  // type declarations (auto-generated vs @types/chrome) make the named type
  // unassignable to its own listener signature.
  const listener = (newState: "active" | "idle" | "locked") => {
    if (newState === "idle") void revokeAll("system_idle", deps);
    else if (newState === "locked") void revokeAll("screen_locked", deps);
  };
  chrome.idle.onStateChanged.addListener(listener);

  return () => {
    chrome.idle.onStateChanged.removeListener(listener);
  };
}

async function revokeAll(reason: "system_idle" | "screen_locked", deps: IdleSessionGuardDeps): Promise<void> {
  const sessions = await deps.sessionManager.listActiveSessions();
  if (sessions.length === 0) return;
  console.info(
    `[aibuddy] user revoke (${reason}); revoking ${sessions.length} session(s)`,
    sessions.map((s) => ({ domain: s.domain, tabId: s.tabId })),
  );
  // Sequential to keep log output ordered and avoid stampeding chrome.debugger /
  // chrome.tabs APIs. The cleanup path is fast per-session, and N is small.
  for (const s of sessions) {
    try {
      await deps.endSessionWithCleanup(s.tabId, reason);
    } catch (err) {
      console.warn("[aibuddy] idle revoke failed for session", { tabId: s.tabId }, err);
    }
  }
}
