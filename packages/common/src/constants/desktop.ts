/**
 * Fixed loopback port for the desktop app's in-process HTTP + WebSocket layer:
 * Electron main serves it (see apps/desktop local-api-server), and the renderer +
 * the shared `use-websocket` hook target it.
 *
 * Chosen in the uncommon registered range (1024–49151) to avoid colliding with
 * common local dev servers (3000 / 500x / 800x) and the OS ephemeral range
 * (49152+, which the OS hands out for outbound connections). A bind clash is still
 * handled gracefully (EADDRINUSE → logged, the app boots without loopback), but a
 * rare port keeps that from happening in the first place. Single source of truth —
 * main and renderer both import this so the number never drifts across bundles.
 */
export const DESKTOP_LOOPBACK_PORT = 38273;

/**
 * The loopback API binds to IPv4 localhost ONLY — never all interfaces, which would
 * expose the single-user (admin-granted) API to the LAN. Clients target the same
 * literal address, so no `localhost` → ::1 resolution can miss the listener.
 */
export const DESKTOP_LOOPBACK_HOST = "127.0.0.1";

/** Base URL of the desktop loopback API (HTTP); the WebSocket uses the same host + port. */
export const DESKTOP_LOOPBACK_ORIGIN = `http://${DESKTOP_LOOPBACK_HOST}:${DESKTOP_LOOPBACK_PORT}`;
