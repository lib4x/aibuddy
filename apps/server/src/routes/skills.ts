import { Hono } from "hono";

import { installSkillSchema, skillDetailQuerySchema, skillFileQuerySchema, updateSkillSchema } from "@zapvol/common";
import type { SkillSource } from "@zapvol/common";
import { createSkillService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createSkillRepository } from "@/repositories/skill-repository";

const app = new Hono<AppEnv>();
const skillService = createSkillService(createSkillRepository(db), createLogger("skill"));

// GET /api/skills — list all skills (system + user)
app.get(
  "/",
  h({ auth: true }, async ({ user }) => {
    return skillService.list(user.id);
  }),
);

// GET /api/skills/:name — skill detail
app.get(
  "/:name",
  h({ auth: true, query: skillDetailQuerySchema }, async ({ user, params, validQuery }) => {
    const name = decodeURIComponent(params.name);
    const source = (validQuery.source ?? "system") as SkillSource;
    return skillService.getDetail(name, source, user.id);
  }),
);

// GET /api/skills/:name/file — read a file within a skill
app.get(
  "/:name/file",
  h({ auth: true, query: skillFileQuerySchema }, async ({ user, params, validQuery }) => {
    const name = decodeURIComponent(params.name);
    const content = await skillService.readFile(name, validQuery.source as SkillSource, user.id, validQuery.path);
    return { path: validQuery.path, content };
  }),
);

// POST /api/skills — install a skill
app.post(
  "/",
  h({ auth: true, body: installSkillSchema, status: 201 }, async ({ user, body }) => {
    await skillService.toggleEnabled(user.id, body.name, (body.source ?? "user") as SkillSource, true);
    return { name: body.name, enabled: true };
  }),
);

// PATCH /api/skills/:name — update (toggle enabled)
app.patch(
  "/:name",
  h(
    { auth: true, body: updateSkillSchema, query: skillDetailQuerySchema },
    async ({ user, params, body, validQuery }) => {
      const name = decodeURIComponent(params.name);
      const source = (validQuery.source ?? "system") as SkillSource;
      if (body.enabled !== undefined) {
        await skillService.toggleEnabled(user.id, name, source, body.enabled);
      }
      return { name, enabled: body.enabled ?? true };
    },
  ),
);

// DELETE /api/skills/:name — remove a skill record
app.delete(
  "/:name",
  h({ auth: true, query: skillDetailQuerySchema }, async ({ user, params, validQuery }) => {
    const name = decodeURIComponent(params.name);
    const source = (validQuery.source ?? "user") as SkillSource;
    await skillService.toggleEnabled(user.id, name, source, false);
  }),
);

export default app;
