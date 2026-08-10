import { desc, eq } from "drizzle-orm";

import type { Project } from "@aibuddy/common";
import type { ProjectRepository } from "@aibuddy/backend";

import type { DesktopDatabase } from "../db";
import { project } from "../db/schemas";

function toProject(row: typeof project.$inferSelect): Project {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    color: row.color,
    icon: row.icon,
    isArchived: row.isArchived === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createProjectRepository(db: DesktopDatabase): ProjectRepository {
  return {
    async list() {
      return db.select().from(project).orderBy(desc(project.updatedAt)).all().map(toProject);
    },

    async get(_userId, projectId) {
      const row = db.select().from(project).where(eq(project.id, projectId)).get();
      if (!row) return null;
      return toProject(row);
    },

    async create(_userId, data) {
      const now = Date.now();
      const id = crypto.randomUUID();

      db.insert(project)
        .values({
          id,
          name: data.name,
          description: data.description ?? null,
          color: data.color ?? null,
          icon: data.icon ?? null,
          isArchived: 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      return toProject(db.select().from(project).where(eq(project.id, id)).get()!);
    },

    async update(projectId, data) {
      const now = Date.now();
      const updates: Record<string, unknown> = { updatedAt: now };

      if (data.name !== undefined) updates.name = data.name;
      if (data.description !== undefined) updates.description = data.description;
      if (data.color !== undefined) updates.color = data.color;
      if (data.icon !== undefined) updates.icon = data.icon;
      if (data.isArchived !== undefined) updates.isArchived = data.isArchived ? 1 : 0;

      db.update(project)
        .set(updates as typeof project.$inferInsert)
        .where(eq(project.id, projectId))
        .run();

      return toProject(db.select().from(project).where(eq(project.id, projectId)).get()!);
    },

    async remove(projectId) {
      db.delete(project).where(eq(project.id, projectId)).run();
    },
  };
}
