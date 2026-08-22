import { Hono } from "hono";

import { createUserModelSchema, modelLookupSchema, updateUserModelSchema } from "@aibuddy/common";
import { lookupOpenRouterModel, type ModelService } from "@aibuddy/core";

import type { H } from "../h";
import type { AppEnv } from "../types";

export interface ModelsRouteDeps {
  h: H;
  service: ModelService;
}

// Model catalog + per-user BYOK models. Shared by server (platform catalog + PG
// user_model table) and desktop (a single BYOK-only `model` table). Route order
// matters: /user + /lookup must precede /:slug so the literal paths aren't
// captured by the slug param.
export function createModelsRoute({ h, service }: ModelsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // GET /api/models — full catalog (platform models on server; BYOK models on desktop).
  app.get(
    "/",
    h({}, async () => service.list()),
  );

  // GET /api/models/user — the caller's BYOK models.
  app.get(
    "/user",
    h({ auth: true }, async ({ user }) => service.listUserModels(user.id)),
  );

  // POST /api/models/user — add (or upsert) a BYOK model.
  app.post(
    "/user",
    h({ auth: true, body: createUserModelSchema, status: 201 }, async ({ user, body }) =>
      service.addUserModel(user.id, body),
    ),
  );

  // PATCH /api/models/user/:id — update a BYOK model.
  app.patch(
    "/user/:id",
    h({ auth: true, body: updateUserModelSchema }, async ({ user, body, params }) =>
      service.updateUserModel(user.id, params.id, body),
    ),
  );

  // DELETE /api/models/user/:id — remove a BYOK model.
  app.delete(
    "/user/:id",
    h({ auth: true }, async ({ user, params }) => {
      await service.removeUserModel(user.id, params.id);
      return null;
    }),
  );

  // POST /api/models/lookup — resolve model metadata from OpenRouter (external API).
  app.post(
    "/lookup",
    h({ auth: true, body: modelLookupSchema }, async ({ body }) => lookupOpenRouterModel(body.modelId)),
  );

  // GET /api/models/:slug — a single system model by slug. MUST stay after /user + /lookup.
  app.get(
    "/:slug",
    h({}, async ({ params }) => service.getSysModelBySlug(params.slug)),
  );

  return app;
}
