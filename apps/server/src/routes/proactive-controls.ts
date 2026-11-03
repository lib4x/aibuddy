import { Hono } from "hono";

import {
  createProactiveHoldSchema,
  proactiveConversationQuerySchema,
  registerProactiveOwnershipSchema,
  releaseProactiveHoldSchema,
  reviewProactiveCoverageSchema,
} from "@aibuddy/common";
import { createProactiveControlService } from "@aibuddy/core";

import { h } from "@/lib/h";
import { db } from "@/db";
import { createProactiveControlRepository } from "@/repositories/proactive-control-repository";

const app = new Hono();
const service = createProactiveControlService(createProactiveControlRepository(db));
app.get(
  "/snapshot",
  h({ auth: true, query: proactiveConversationQuerySchema }, ({ user, validQuery }) =>
    service.loadSnapshot(user.id, validQuery.conversationId),
  ),
);
app.post(
  "/holds",
  h({ auth: true, body: createProactiveHoldSchema, status: 201 }, ({ user, body }) => service.addHold(user.id, body)),
);
app.post(
  "/holds/:id/release",
  h({ auth: true, body: releaseProactiveHoldSchema }, async ({ user, params, body }) => {
    await service.releaseHold(user.id, params.id, body.reason);
    return { ok: true };
  }),
);
app.post(
  "/ownership",
  h({ auth: true, body: registerProactiveOwnershipSchema }, async ({ user, body }) => {
    await service.registerOwnership(user.id, body.conversationId, body.taskId);
    return { ok: true };
  }),
);
app.post(
  "/ownership/revoke",
  h({ auth: true, body: registerProactiveOwnershipSchema }, async ({ user, body }) => {
    await service.removeOwnership(user.id, body.conversationId, body.taskId);
    return { ok: true };
  }),
);
app.post(
  "/coverage/review",
  h({ auth: true, body: reviewProactiveCoverageSchema }, async ({ user, body }) => {
    await service.reviewCoverage(user.id, body);
    return { ok: true };
  }),
);
export default app;
