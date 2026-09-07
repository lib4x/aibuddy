/**
 * Exact browser origins allowed for both CORS (Hono) and better-auth trusted
 * origins. Single source so the two never drift (see DEPLOYMENT.md §0.2).
 *
 * Production value is a comma-separated list of exact origins — no path, no
 * trailing slash, e.g. `WEB_ORIGINS=https://app.aibuddy.day`. Defaults to the
 * local web + desktop dev origins when unset.
 */
export const webOrigins = (process.env.WEB_ORIGINS ?? "http://localhost:8000,http://localhost:8002")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
