// Windows-friendly graceful-shutdown test harness.
//
// Why this exists: on Windows the console/PowerShell force-kills a process on
// Ctrl+C before its async SIGINT handler can finish, so graceful shutdown
// (abort in-flight agent → finalize → persist to DB) can never be verified with
// Ctrl+C. There is also no reliable way to send a graceful SIGINT/SIGTERM to
// another process on Windows (`child.kill()` maps to a hard TerminateProcess).
//
// This harness sidesteps all of that: it launches the server with its stdin
// piped, and when YOU press ENTER here it writes `stop` to that stdin. The
// server's dev-only stdin trigger then calls the exact same shutdown() as a real
// SIGTERM would — but as an in-process event, so nothing races or kills it. You
// get to see the full shutdown log sequence and the real exit code + timing,
// which is what production (Linux SIGTERM + grace period) will do.
//
// Usage (from repo root OR apps/server):
//   node apps/server/scripts/graceful-stop-test.mjs
//
// Then:
//   1. Wait for "Server running on http://localhost:8001".
//   2. In the app, start a task and let the agent actually produce output.
//   3. Come back here and press ENTER (NOT Ctrl+C) to trigger graceful shutdown.
//   4. Watch for: abort.all → assistant.saved → server.stopped, and exit code 0.
//   5. Verify in the DB the task's lastFinishReason = "interrupted" with the
//      partial assistant message saved.

import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const serverDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Single process, tsx as an in-process loader (no tsx-CLI child to force-kill).
const child = spawn("node", ["--import", "tsx", "src/index.ts"], {
  cwd: serverDir,
  stdio: ["pipe", "inherit", "inherit"], // pipe stdin so we can write `stop`; inherit logs
  env: process.env,
});

let stopSentAt = 0;

console.log("\n[harness] starting server (node --import tsx src/index.ts)…");
console.log("[harness] once it's up: start a task in the app, let the agent produce output,");
console.log("[harness] then press ENTER here to gracefully stop. Do NOT press Ctrl+C.\n");

// Read THIS terminal for the operator's ENTER, then forward `stop` to the server.
process.stdin.resume();
process.stdin.setEncoding("utf8");
process.stdin.on("data", () => {
  if (stopSentAt) return; // ignore repeats
  stopSentAt = Date.now();
  console.log("\n[harness] → writing 'stop' to server stdin (graceful shutdown, no OS signal)…\n");
  child.stdin.write("stop\n");
});

child.on("exit", (code, signal) => {
  const when = stopSentAt ? `${Date.now() - stopSentAt}ms after stop was sent` : "before any stop was sent";
  console.log(`\n[harness] server exited: code=${code} signal=${signal} (${when})`);
  if (stopSentAt && code === 0) {
    console.log("[harness] ✓ clean graceful shutdown. Now check the DB: the task should be");
    console.log("[harness]   isActive=false, lastFinishReason='interrupted', with its partial message saved.");
  } else if (stopSentAt) {
    console.log("[harness] ✗ non-zero exit / signal after stop — check the shutdown log above.");
  }
  process.exit(code ?? 0);
});

child.on("error", (err) => {
  console.error("[harness] failed to spawn server:", err);
  process.exit(1);
});
