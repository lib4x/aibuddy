import { Hono } from "hono";

import { createApiKeySchema, updateApiKeySchema, validateApiKeySchema } from "@aibuddy/common";
import type { ApiKeyService } from "@aibuddy/backend";

import type { H } from "../h";
import type { AppEnv } from "../types";

export interface ApiKeysRouteDeps {
  h: H;
  service: ApiKeyService;
}

export function createApiKeysRoute({ h, service }: ApiKeysRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/api-keys
  app.get(
    "/",
    h({ auth: true }, async ({ user }) => {
      return service.list(user.id);
    }),
  );

  // POST /api/api-keys
  app.post(
    "/",
    h({ auth: true, body: createApiKeySchema, status: 201 }, async ({ user, body }) => {
      return service.upsert(user.id, body);
    }),
  );

  // POST /api/api-keys/validate
  app.post(
    "/validate",
    h({ auth: true, body: validateApiKeySchema }, async ({ body }) => {
      return service.validate(body);
    }),
  );

  // PATCH /api/api-keys/:provider
  app.patch(
    "/:provider",
    h({ auth: true, body: updateApiKeySchema }, async ({ user, params, body }) => {
      return service.update(user.id, params.provider, body);
    }),
  );

  // DELETE /api/api-keys/:provider
  app.delete(
    "/:provider",
    h({ auth: true }, async ({ user, params }) => {
      return service.remove(user.id, params.provider);
    }),
  );

  return app;
}
