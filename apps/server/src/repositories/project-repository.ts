import { and, eq } from "drizzle-orm";

import type { ProjectRepository } from "@aibuddy/backend";

import type { Database } from "@/db";
import { project } from "@/db/schemas";
import { toProject } from "@/mappers/project-mapper";

export function createProjectRepository(db: Database): ProjectRepository {
  return {
    async list(userId) {
      const rows = await db.query.project.findMany({
        where: eq(project.userId, userId),
        orderBy: (p, { desc }) => desc(p.updatedAt),
      });
      return rows.map(toProject);
    },

    async get(userId, projectId) {
      const row = await db.query.project.findFirst({
        where: and(eq(project.id, projectId), eq(project.userId, userId)),
      });
      if (!row) return null;
      return toProject(row);
    },

    async create(userId, data) {
      const [row] = await db
        .insert(project)
        .values({
          userId,
          name: data.name,
          description: data.description ?? null,
          color: data.color ?? null,
          icon: data.icon ?? null,
        })
        .returning();
      return toProject(row);
    },

    async update(projectId, data) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.name !== undefined) updates.name = data.name;
      if (data.description !== undefined) updates.description = data.description;
      if (data.color !== undefined) updates.color = data.color;
      if (data.icon !== undefined) updates.icon = data.icon;
      if (data.isArchived !== undefined) updates.isArchived = data.isArchived;

      const [updated] = await db.update(project).set(updates).where(eq(project.id, projectId)).returning();
      return toProject(updated);
    },

    async remove(projectId) {
      await db.delete(project).where(eq(project.id, projectId));
    },
  };
}
