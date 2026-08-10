import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { reasoningEffortSchema } from "@aibuddy/common";
import { AppError } from "@aibuddy/backend";

import { h } from "@/lib/h";
import { lookupOpenRouterModel } from "@/lib/openrouter";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { userModel } from "@/db/schemas";
import { toUserModelAsModel } from "@/mappers/model-mapper";
import { serverServices } from "@/service-registry";

const app = new Hono<AppEnv>();
const modelService = serverServices.model;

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
  h({ auth: true }, async ({ user }) => {
    const rows = await db.select().from(userModel).where(eq(userModel.userId, user.id));
    return rows.map(toUserModelAsModel);
  }),
);

const createUserModelSchema = z.object({
  provider: z.string().min(1),
  modelId: z.string().min(1),
  displayName: z.string().min(1),
  contextWindow: z.number().int().positive(),
  maxOutput: z.number().int().positive(),
  inputPrice: z.number().min(0),
  outputPrice: z.number().min(0),
  reasoningEffort: reasoningEffortSchema.optional(),
});

// POST /api/models/user — add user model
app.post(
  "/user",
  h({ auth: true, body: createUserModelSchema, status: 201 }, async ({ user, body }) => {
    const [row] = await db
      .insert(userModel)
      .values({
        userId: user.id,
        provider: body.provider,
        slug: body.modelId,
        name: body.displayName,
        contextWindow: body.contextWindow,
        maxOutput: body.maxOutput,
        inputPrice: body.inputPrice,
        outputPrice: body.outputPrice,
        ...(body.reasoningEffort !== undefined && { reasoningEffort: body.reasoningEffort }),
      })
      .onConflictDoUpdate({
        target: [userModel.userId, userModel.provider, userModel.slug],
        set: {
          name: body.displayName,
          contextWindow: body.contextWindow,
          maxOutput: body.maxOutput,
          inputPrice: body.inputPrice,
          outputPrice: body.outputPrice,
          ...(body.reasoningEffort !== undefined && { reasoningEffort: body.reasoningEffort }),
          updatedAt: new Date(),
        },
      })
      .returning();
    return toUserModelAsModel(row);
  }),
);

const updateUserModelSchema = z.object({
  modelId: z.string().min(1).optional(),
  displayName: z.string().min(1).optional(),
  contextWindow: z.number().int().positive().optional(),
  maxOutput: z.number().int().positive().optional(),
  inputPrice: z.number().min(0).optional(),
  outputPrice: z.number().min(0).optional(),
  reasoningEffort: reasoningEffortSchema.optional(),
});

// PATCH /api/models/user/:id — update user model
app.patch(
  "/user/:id",
  h({ auth: true, body: updateUserModelSchema }, async ({ user, body, params }) => {
    const [row] = await db
      .update(userModel)
      .set({
        ...(body.modelId !== undefined && { slug: body.modelId }),
        ...(body.displayName !== undefined && { name: body.displayName }),
        ...(body.contextWindow !== undefined && { contextWindow: body.contextWindow }),
        ...(body.maxOutput !== undefined && { maxOutput: body.maxOutput }),
        ...(body.inputPrice !== undefined && { inputPrice: body.inputPrice }),
        ...(body.outputPrice !== undefined && { outputPrice: body.outputPrice }),
        ...(body.reasoningEffort !== undefined && { reasoningEffort: body.reasoningEffort }),
        updatedAt: new Date(),
      })
      .where(and(eq(userModel.id, params.id), eq(userModel.userId, user.id)))
      .returning();
    if (!row) throw AppError.notFound("User model not found");
    return toUserModelAsModel(row);
  }),
);

// DELETE /api/models/user/:id — remove user model
app.delete(
  "/user/:id",
  h({ auth: true }, async ({ user, params }) => {
    await db.delete(userModel).where(and(eq(userModel.id, params.id), eq(userModel.userId, user.id)));
    return null;
  }),
);

// POST /api/models/lookup — lookup model info from OpenRouter
app.post(
  "/lookup",
  h({ auth: true, body: z.object({ modelId: z.string().min(1) }) }, async ({ body }) => {
    return lookupOpenRouterModel(body.modelId);
  }),
);

// GET /api/models/:slug
app.get(
  "/:slug",
  h({}, async ({ params }) => {
    return modelService.getSysModelBySlug(params.slug);
  }),
);

export default app;
