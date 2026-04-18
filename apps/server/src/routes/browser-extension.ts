import { Hono } from "hono";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { formatDevPairingToken } from "@/infra/browser-pairing";

const app = new Hono<AppEnv>();

const DEFAULT_DEV_WS_URL = "ws://localhost:8001/ws/browser";

// GET /api/browser-extension/pairing-token
app.get(
  "/pairing-token",
  h({ auth: true }, async ({ user }) => {
    return {
      token: formatDevPairingToken(user.id),
      serverUrl: process.env.BROWSER_BRIDGE_WS_URL?.trim() || DEFAULT_DEV_WS_URL,
    };
  }),
);

export default app;
