/**
 * Post-mutation DOM stability waiter.
 *
 * After a mutating action (click, type, hover, press_key, scroll), the page
 * often needs a few frames to settle — a React re-render, a client-side route
 * change, a fetch that swaps in new content. Returning immediately means the
 * agent's next `extract` captures a transitional DOM and, worse, the uid cache
 * is based on a state that's already stale.
 *
 * Strategy: inject a promise-returning script that
 *   1. Records `location.href` on entry.
 *   2. Starts a MutationObserver watching document for childList/attributes/
 *      characterData/subtree changes.
 *   3. Arms a "quiet-window" timer that resolves when `quietWindowMs` passes
 *      with no new mutations.
 *   4. Caps the total wait at `timeoutMs` — the timer fires even on pages with
 *      persistent background mutations (ticker clocks, polling heartbeats).
 *
 * The callback pattern (caller provides `evaluate`, this module builds the
 * script and parses the result) keeps CDP transport in debugger-controller.ts
 * — this file has no CDP / chrome.* deps and can be unit-tested in isolation.
 *
 * The `urlChanged` signal closes the SPA-route-change gap: `Page.frameNavigated`
 * doesn't fire on client-side router transitions (React Router, Next.js app
 * router, Vue Router, TanStack Router), so the uid cache would otherwise survive
 * a navigation that replaces every element on the page. Callers invalidate the
 * cache whenever `urlChanged === true`.
 */

export interface DomStabilityOptions {
  /** How long the MutationObserver must see zero mutations before we call it settled. */
  quietWindowMs?: number;
  /** Hard ceiling — pages with persistent background mutations would never settle. */
  timeoutMs?: number;
}

export interface DomStabilityResult {
  /** True when location.href changed between script entry and resolution — SPA route change. */
  urlChanged: boolean;
  /** Mutation records observed during the wait (capped to avoid memory pressure on noisy pages). */
  mutationCount: number;
  /** True when timeoutMs elapsed before the quiet window was achieved. Advisory only. */
  timedOut: boolean;
}

// Calibration: 120ms quiet window is enough to span a React micro-task flush +
// requestAnimationFrame commit without letting the agent perceive a delay.
// 1500ms ceiling keeps a single click from stalling for >1.5s even if the page
// never settles — the agent's next extract re-snapshots anyway.
const DEFAULT_QUIET_WINDOW_MS = 120;
const DEFAULT_TIMEOUT_MS = 1500;
// Mutation record cap — prevents the in-page counter from becoming a memory
// proxy for hostile pages. We only care that it's >0 for telemetry.
const MUTATION_CAP = 1000;

export type EvaluateAwaitFn = (expression: string) => Promise<unknown>;

export async function waitForStableDom(
  evaluate: EvaluateAwaitFn,
  opts?: DomStabilityOptions,
): Promise<DomStabilityResult> {
  const quietMs = opts?.quietWindowMs ?? DEFAULT_QUIET_WINDOW_MS;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const raw = await evaluate(buildStabilityScript(quietMs, timeoutMs));
  return parseStabilityResult(raw);
}

export function buildStabilityScript(quietMs: number, timeoutMs: number): string {
  // IIFE returning a Promise; caller must use Runtime.evaluate with awaitPromise:true.
  return `(() => new Promise((resolve) => {
    const startUrl = String(location.href || "");
    let count = 0;
    let quietTimer = null;
    let done = false;
    const finish = (timedOut) => {
      if (done) return;
      done = true;
      try { obs.disconnect(); } catch {}
      if (quietTimer) clearTimeout(quietTimer);
      clearTimeout(deadline);
      resolve({
        urlChanged: String(location.href || "") !== startUrl,
        mutationCount: count,
        timedOut: !!timedOut,
      });
    };
    const armQuiet = () => {
      if (quietTimer) clearTimeout(quietTimer);
      quietTimer = setTimeout(() => finish(false), ${quietMs});
    };
    const obs = new MutationObserver((records) => {
      count = Math.min(count + records.length, ${MUTATION_CAP});
      armQuiet();
    });
    obs.observe(document, { childList: true, subtree: true, attributes: true, characterData: true });
    armQuiet();
    const deadline = setTimeout(() => finish(true), ${timeoutMs});
  }))()`;
}

function parseStabilityResult(raw: unknown): DomStabilityResult {
  if (raw && typeof raw === "object") {
    const r = raw as Partial<DomStabilityResult>;
    return {
      urlChanged: !!r.urlChanged,
      mutationCount: typeof r.mutationCount === "number" ? r.mutationCount : 0,
      timedOut: !!r.timedOut,
    };
  }
  // Malformed result — treat as "we don't know, assume stable". The next
  // extract re-snapshots the AX tree regardless, so false-stable is recoverable;
  // false-timeout would erroneously invalidate the uid cache.
  return { urlChanged: false, mutationCount: 0, timedOut: false };
}
