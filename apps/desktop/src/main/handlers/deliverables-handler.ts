import { ipcMain } from "electron";

import type { DeliveryService } from "@aibuddy/core";

const LOCAL_USER = "local-user";

/**
 * Only `deliverables:raw` stays on IPC — the JSON list/content endpoints are
 * served by the loopback HTTP layer (createApp). `raw` returns base64 (IPC-safe)
 * because the client's api module fetches `/api/deliverables/:id/raw` with a
 * RELATIVE URL that wouldn't reach the desktop loopback; the renderer turns the
 * base64 into a blob object URL.
 */
export function registerDeliverablesHandlers(deliveryService: DeliveryService) {
  ipcMain.handle("deliverables:raw", async (_event, id: string) => {
    const { bytes, mediaType, name } = await deliveryService.getArtifactBytes(LOCAL_USER, id);
    return { base64: bytes.toString("base64"), mediaType, name };
  });
}
