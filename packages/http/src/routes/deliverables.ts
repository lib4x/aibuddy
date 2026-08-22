import { Hono } from "hono";

import { deliveryListQuerySchema } from "@aibuddy/common";
import type { ArtifactContent, Delivery, DeliveryArtifactListItem } from "@aibuddy/common";
import type { DeliveryService } from "@aibuddy/core";

import type { H } from "../h";
import type { RequireAuth } from "../require-auth";
import type { AppEnv } from "../types";

export interface DeliverablesRouteDeps {
  h: H;
  requireAuth: RequireAuth;
  service: DeliveryService;
}

// Read-only surface — serves bytes from FileStorage (materialized at `complete`),
// not a live sandbox. Shared by server (R2 storage) and desktop (local FS).
export function createDeliverablesRoute({ h, requireAuth, service }: DeliverablesRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/deliverables?hostId= — a user's deliverables; omit hostId for the cross-task /deliverables view.
  app.get(
    "/",
    h(
      { auth: true, query: deliveryListQuerySchema },
      async ({ user, validQuery }): Promise<DeliveryArtifactListItem[]> =>
        service.listArtifacts(user.id, validQuery.hostId),
    ),
  );

  // GET /api/deliverables/deliveries?hostId= — a host's delivery events (grouping + summaries).
  app.get(
    "/deliveries",
    h(
      { auth: true, query: deliveryListQuerySchema },
      async ({ user, validQuery }): Promise<Delivery[]> =>
        validQuery.hostId ? service.listDeliveries(user.id, validQuery.hostId) : [],
    ),
  );

  // GET /api/deliverables/:id/content — text preview (md / txt / code). Binary → /raw.
  app.get(
    "/:id/content",
    h(
      { auth: true },
      async ({ user, params }): Promise<ArtifactContent> => service.getArtifactContent(user.id, params.id),
    ),
  );

  // GET /api/deliverables/:id/raw[?download=1] — raw bytes for image preview / download.
  // Bare response (byte stream), so it cannot go through h() (which JSON-wraps). AppError → global onError.
  app.get("/:id/raw", requireAuth, async (c) => {
    const user = c.get("user");
    const { bytes, mediaType, name } = await service.getArtifactBytes(user.id, c.req.param("id"));
    const download = c.req.query("download") === "1";
    return new Response(new Uint8Array(bytes), {
      headers: {
        "Content-Type": mediaType ?? "application/octet-stream",
        "Content-Length": String(bytes.byteLength),
        ...(download && { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}` }),
      },
    });
  });

  return app;
}
