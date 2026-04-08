import { Hono } from "hono";

import { createApiKeySchema, updateApiKeySchema, validateApiKeySchema } from "@zapvol/common";
import { createApiKeyService, createPlaintextKeyEncryption } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createApiKeyRepository } from "@/repositories/api-key-repository";

const app = new Hono<AppEnv>();
const apiKeyService = createApiKeyService(
  createApiKeyRepository(db),
  createPlaintextKeyEncryption(),
  undefined,
  createLogger("api-key"),
);

// GET /api/api-keys
app.get(
  "/",
  h({ auth: true }, async ({ user }) => {
    return apiKeyService.list(user.id);
  }),
);

// POST /api/api-keys
app.post(
  "/",
  h({ auth: true, body: createApiKeySchema, status: 201 }, async ({ user, body }) => {
    return apiKeyService.upsert(user.id, body);
  }),
);

// POST /api/api-keys/validate
app.post(
  "/validate",
  h({ auth: true, body: validateApiKeySchema }, async ({ body }) => {
    return apiKeyService.validate(body);
  }),
);

// PATCH /api/api-keys/:provider
app.patch(
  "/:provider",
  h({ auth: true, body: updateApiKeySchema }, async ({ user, params, body }) => {
    return apiKeyService.update(user.id, params.provider, body);
  }),
);

// DELETE /api/api-keys/:provider
app.delete(
  "/:provider",
  h({ auth: true }, async ({ user, params }) => {
    return apiKeyService.remove(user.id, params.provider);
  }),
);

export default app;
