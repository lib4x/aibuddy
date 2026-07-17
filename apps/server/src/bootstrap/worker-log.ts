/**
 * Redirect this (worker) process's file logging to a sibling of the API's log
 * file, so worker and API logs don't interleave in one file.
 *
 * Timing: `@/lib/logger` reads `process.env.LOG_FILE` once at module init, and
 * that value is only present after `dotenv/config` runs. So this must execute
 * AFTER dotenv and BEFORE the logger import. It's a side-effect module imported
 * between the two in `worker.ts` — inline statements can't sit "between" imports
 * (ES module import side effects run in order; plain statements run after all of
 * them).
 *
 * Resolution:
 *   - WORKER_LOG_FILE set  → use it verbatim.
 *   - else LOG_FILE set    → sibling `<dir>/worker<ext>` (./logs/server.log → ./logs/worker.log).
 *   - else                 → no-op; the worker stays terminal-only like the API.
 */

import path from "node:path";

const explicit = process.env.WORKER_LOG_FILE;
if (explicit) {
  process.env.LOG_FILE = explicit;
} else if (process.env.LOG_FILE) {
  const dir = path.dirname(process.env.LOG_FILE);
  const ext = path.extname(process.env.LOG_FILE) || ".log";
  process.env.LOG_FILE = path.join(dir, `worker${ext}`);
}
