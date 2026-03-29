import { Hono } from "hono";

import { h } from "@/lib/h";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createModelService } from "@/services/model-service";

const app = new Hono<AppEnv>();
const modelService = createModelService(db);

// GET /api/models
app.get(
  "/",
  h({}, async () => {
    return modelService.list();
  }),
);

// GET /api/models/user — user's custom models
app.get(
  "/user",
  h({ auth: true }, async () => {
    // TODO: query user-specific models
    return [];
  }),
);

// POST /api/models/user — add user model
app.post(
  "/user",
  h({ auth: true, status: 201 }, async () => {
    // TODO: create user model
    return {};
  }),
);

// DELETE /api/models/user/:id — remove user model
app.delete(
  "/user/:id",
  h({ auth: true }, async () => {
    // TODO: delete user model
    return null;
  }),
);

// GET /api/models/:slug
app.get(
  "/:slug",
  h({}, async ({ params }) => {
    return modelService.getBySlug(params.slug);
  }),
);

export default app;
