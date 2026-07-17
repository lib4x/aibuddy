/**
 * Deliverables — API boundary schemas.
 */

import { z } from "zod";

/** Query for listing deliverable artifacts. Omit `hostId` for the cross-task /deliverables view. */
export const deliveryListQuerySchema = z.object({
  /** Restrict to one host (task/chat) — used by the per-task work panel. */
  hostId: z.string().optional(),
});

export type DeliveryListQuery = z.infer<typeof deliveryListQuerySchema>;
