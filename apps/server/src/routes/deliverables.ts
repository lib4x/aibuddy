import { Hono } from "hono";

import { deliveryListQuerySchema } from "@aibuddy/common";
import type { ArtifactContent, Delivery, DeliveryArtifactListItem } from "@aibuddy/common";
import { createDeliveryService } from "@aibuddy/backend";

import { h } from "@/lib/h";
import { createR2Client } from "@/lib/r2";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createR2FileStorage } from "@/infra/r2-file-storage";
import { requireAuth } from "@/middleware/auth";
import { createDeliveryRepository } from "@/repositories/delivery-repository";

const app = new Hono<AppEnv>();

// Read-only surface — serves bytes from FileStorage (materialized at `complete`), not a live sandbox.
const deliveryService = createDeliveryService(createDeliveryRepository(db), createR2FileStorage(createR2Client()));

// GET /api/deliverables?hostId= — a user's deliverables; omit hostId for the cross-task /deliverables view.
app.get(
  "/",
  h(
    { auth: true, query: deliveryListQuerySchema },
    async ({ user, validQuery }): Promise<DeliveryArtifactListItem[]> =>
      deliveryService.listArtifacts(user.id, validQuery.hostId),
  ),
);

// GET /api/deliverables/deliveries?hostId= — a host's delivery events (grouping + summaries).
app.get(
  "/deliveries",
  h(
    { auth: true, query: deliveryListQuerySchema },
    async ({ user, validQuery }): Promise<Delivery[]> =>
      validQuery.hostId ? deliveryService.listDeliveries(user.id, validQuery.hostId) : [],
  ),
);

// GET /api/deliverables/:id/content — text preview (md / txt / code). Binary → /raw.
app.get(
  "/:id/content",
  h(
    { auth: true },
    async ({ user, params }): Promise<ArtifactContent> => deliveryService.getArtifactContent(user.id, params.id),
  ),
);

// GET /api/deliverables/:id/raw[?download=1] — raw bytes for image preview / download.
// Bare response (byte stream), so it cannot go through h() (which JSON-wraps). AppError → global onError.
app.get("/:id/raw", requireAuth, async (c) => {
  const user = c.get("user");
  const { bytes, mediaType, name } = await deliveryService.getArtifactBytes(user.id, c.req.param("id"));
  const download = c.req.query("download") === "1";
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": mediaType ?? "application/octet-stream",
      "Content-Length": String(bytes.byteLength),
      ...(download && { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}` }),
    },
  });
});

export default app;
