/**
 * Tool-execution heartbeat for the SDK chunk timeout.
 *
 * `agent.stream({ timeout: { chunkMs } })` aborts the whole stream when no chunk crosses the
 * streamText pipeline for `chunkMs` (default 120s). A tool whose `execute()` is a plain async
 * function emits no such chunk while it runs — a shell / subagent that stays silent past 120s trips
 * it, undermining the `execute` / `task` per-tool exemption (which only lifts `toolMs`, never the
 * global, un-overridable `chunkMs`). Full trace: `ai-sdk/stream-timeouts` doc.
 *
 * The only signal that resets `chunkMs` from inside a tool is a value the tool yields — the SDK
 * re-emits it as a preliminary tool-result, which flows through the streamText pipeline and re-arms
 * the timer. This helper yields an empty snapshot every `intervalMs` while `work` runs, purely to
 * re-arm `chunkMs`. Preliminary snapshots never enter the model context (only the tool's LAST yield
 * does — see `@ai-sdk/provider-utils` `types/execute-tool.ts`), so the payload is a throwaway. Rich
 * per-line output stays on the `writeTransient` side channel (a different stream plane), so nothing
 * is sent twice.
 */

/** Heartbeat cadence — comfortably below `DEFAULT_CHUNK_TIMEOUT_MS` (120s) so the timer never fires. */
export const TOOL_HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Yield `makeBeat()` every `intervalMs` until `work` settles, then stop. Does NOT yield `work`'s
 * value — the caller re-awaits `work` for the real result (and to rethrow on failure). The internal
 * `.then` handler on `work` marks completion without consuming the outcome, so re-awaiting is safe
 * and no unhandled rejection escapes.
 */
export async function* emitHeartbeatsUntil<T>(
  work: Promise<unknown>,
  makeBeat: () => T,
  intervalMs: number = TOOL_HEARTBEAT_INTERVAL_MS,
): AsyncGenerator<T> {
  let settled = false;
  const done = work.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );

  while (!settled) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = await Promise.race([
      done.then(() => "done" as const),
      new Promise<"beat">((resolve) => {
        timer = setTimeout(() => resolve("beat"), intervalMs);
      }),
    ]);
    if (timer) clearTimeout(timer);
    if (tick === "beat" && !settled) yield makeBeat();
  }
}
