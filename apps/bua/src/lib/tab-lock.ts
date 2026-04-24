/**
 * Per-tab serial execution lock.
 *
 * Two concurrent BUA actions routed to the same tab interleave at the CDP
 * layer: `Input.dispatchMouseEvent` for click-A and `Input.insertText` for
 * type-B can arrive out of order, against a DOM whose focus / scroll / modal
 * state has been mutated by the other call. The result is undefined behaviour
 * — the agent sees ambiguous errors or, worse, a wrong-field keystroke.
 *
 * This guard serialises per tab while leaving different tabs free to run in
 * parallel. The shape is a small promise chain per tabId, matching the
 * `withSessionWriteLock` pattern in session-manager.ts — the service worker is
 * single-threaded JS, so a chain is sufficient; each task awaits the previous
 * before entering its critical section.
 *
 * Behavior contract:
 *   - Tasks queued for the same tabId run in FIFO order of `withTabLock` entry.
 *   - A task's rejection does not poison the queue — the next task runs anyway.
 *   - Entries are reaped once the chain drains, so long-lived SWs don't accrue
 *     one Map entry per tab ever seen.
 */

type ChainMap = Map<number, Promise<unknown>>;

const chains: ChainMap = new Map();

export function withTabLock<T>(tabId: number, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(tabId) ?? Promise.resolve();
  // `.then(fn, fn)` runs fn whether prev resolved or rejected — one task's
  // failure must not prevent the next task from running.
  const next = prev.then(fn, fn);
  // The tail used for chaining MUST swallow errors; otherwise a rejection would
  // propagate up the chain and reject every subsequent task's `await prev`.
  const tail: Promise<unknown> = next.then(
    () => undefined,
    () => undefined,
  );
  chains.set(tabId, tail);
  // Reap when no further task has chained on us — keeps the Map from growing
  // one entry per tab ever touched over the SW's lifetime.
  void tail.then(() => {
    if (chains.get(tabId) === tail) chains.delete(tabId);
  });
  return next;
}

/** Test / debug hook — number of tabs currently holding a queue tail. */
export function activeLockCount(): number {
  return chains.size;
}
