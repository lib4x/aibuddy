import { Hono } from "hono";

import { err, ok, skillDetailQuerySchema, skillFileQuerySchema, updateSkillSchema } from "@aibuddy/common";
import type { SkillSource } from "@aibuddy/common";
import { type SkillService } from "@aibuddy/core";
import { UnzipError, unzipToSkillFiles } from "@aibuddy/skill";

import type { H } from "../h";
import type { RequireAuth } from "../require-auth";
import type { AppEnv } from "../types";

export interface SkillsRouteDeps {
  h: H;
  requireAuth: RequireAuth;
  service: SkillService;
}

// Multipart upload size cap — fail fast before reading body into memory. Zip
// must be ≤ 1 MiB; the unzip layer enforces the uncompressed-size budget.
const MAX_ZIP_BYTES = 1 * 1024 * 1024;

export function createSkillsRoute({ h, requireAuth, service }: SkillsRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // ── List + detail + file (unchanged shapes, scope-derived internally) ────

  // GET /api/skills — list all skills (system + user)
  app.get(
    "/",
    h({ auth: true }, async ({ user }) => {
      return service.list(user.id);
    }),
  );

  // GET /api/skills/:name — skill detail
  app.get(
    "/:name",
    h({ auth: true, query: skillDetailQuerySchema }, async ({ user, params, validQuery }) => {
      const name = decodeURIComponent(params.name);
      const source = (validQuery.source ?? "system") as SkillSource;
      return service.getDetail(user.id, name, source);
    }),
  );

  // GET /api/skills/:name/file — read a file within a skill
  app.get(
    "/:name/file",
    h({ auth: true, query: skillFileQuerySchema }, async ({ user, params, validQuery }) => {
      const name = decodeURIComponent(params.name);
      const content = await service.readFile(user.id, name, validQuery.source as SkillSource, validQuery.path);
      return { path: validQuery.path, content };
    }),
  );

  // ── Upload (zip multipart) ────────────────────────────────────────────────
  // POST /api/skills/upload — multipart zip upload
  // h() can't access formData, so we use requireAuth middleware + raw c (same
  // pattern as routes/upload.ts).
  app.post("/upload", requireAuth, async (c) => {
    const user = c.get("user");
    const formData = await c.req.formData();
    const file = formData.get("file");
    if (!file || !(file instanceof File)) {
      return c.json(err("VALIDATION", "No file provided"), 422);
    }
    if (file.size > MAX_ZIP_BYTES) {
      return c.json(err("VALIDATION", `Zip exceeds ${MAX_ZIP_BYTES} bytes`), 422);
    }
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    let files;
    try {
      files = unzipToSkillFiles(buffer);
    } catch (e) {
      if (e instanceof UnzipError) {
        return c.json(err(e.code.toUpperCase(), e.message), 422);
      }
      throw e;
    }

    // Skill name authority is the SKILL.md frontmatter, validated inside
    // `skillRegistry.writeSkill`. We pre-extract here only so the validation
    // failure carries the parsed name in its message; the registry re-parses.
    const skillMd = files.find((f) => f.relPath === "SKILL.md");
    if (!skillMd) {
      return c.json(err("NO_SKILL_MD", "SKILL.md missing from archive"), 422);
    }
    // Cheap frontmatter name probe — full validation is the registry's job.
    const nameMatch = /^---[\s\S]*?\nname:\s*([^\s\n]+)/m.exec(skillMd.content);
    const name = nameMatch?.[1]?.trim();
    if (!name) {
      return c.json(err("NO_SKILL_NAME", "SKILL.md frontmatter must include `name:`"), 422);
    }

    const result = await service.uploadSkill(user.id, name, files);
    return c.json(ok(result), 201);
  });

  // ── Toggle / patch / delete ───────────────────────────────────────────────

  // PATCH /api/skills/:name — toggle enabled flag
  app.patch(
    "/:name",
    h(
      { auth: true, body: updateSkillSchema, query: skillDetailQuerySchema },
      async ({ user, params, body, validQuery }) => {
        const name = decodeURIComponent(params.name);
        const source = (validQuery.source ?? "system") as SkillSource;
        if (body.enabled !== undefined) {
          await service.toggleEnabled(user.id, name, source, body.enabled);
        }
        return { name, enabled: body.enabled ?? true };
      },
    ),
  );

  // DELETE /api/skills/:name — remove
  //
  // For `source = "user"` this is a real removal (storage + DB). For system
  // sources it falls back to toggleEnabled(false) — system skills cannot be
  // physically deleted by a user, but a user can hide them from their library.
  app.delete(
    "/:name",
    h({ auth: true, query: skillDetailQuerySchema }, async ({ user, params, validQuery }) => {
      const name = decodeURIComponent(params.name);
      const source = (validQuery.source ?? "user") as SkillSource;
      if (source === "user") {
        await service.deleteSkill(user.id, name, source);
      } else {
        await service.toggleEnabled(user.id, name, source, false);
      }
    }),
  );

  return app;
}
