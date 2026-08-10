import { ipcMain } from "electron";

import type { DeliveryService } from "@aibuddy/backend";

const LOCAL_USER = "local-user";

/**
 * Deliverables IPC — mirrors the server's /api/deliverables routes. `raw` returns
 * base64 (IPC-safe) which the renderer turns into a blob/object URL.
 */
export function registerDeliverablesHandlers(deliveryService: DeliveryService) {
  ipcMain.handle("deliverables:list", async (_event, hostId?: string) =>
    deliveryService.listArtifacts(LOCAL_USER, hostId),
  );

  ipcMain.handle("deliverables:deliveries", async (_event, hostId: string) =>
    deliveryService.listDeliveries(LOCAL_USER, hostId),
  );

  ipcMain.handle("deliverables:content", async (_event, id: string) =>
    deliveryService.getArtifactContent(LOCAL_USER, id),
  );

  ipcMain.handle("deliverables:raw", async (_event, id: string) => {
    const { bytes, mediaType, name } = await deliveryService.getArtifactBytes(LOCAL_USER, id);
    return { base64: bytes.toString("base64"), mediaType, name };
  });
}
