import { and, eq } from "drizzle-orm";

import { AppError } from "@/lib/app-error";
import type { Database } from "@/db";
import { project } from "@/db/schema";
import { toProject } from "@/mappers/project-mapper";

export function createProjectService(db: Database) {
  /** Verify project belongs to user, throw NOT_FOUND if not */
  async function assertOwnership(userId: string, projectId: string) {
    const row = await db.query.project.findFirst({
      where: and(eq(project.id, projectId), eq(project.userId, userId)),
    });
    if (!row) throw AppError.notFound("Project not found");
    return row;
  }

  return {
    async list(userId: string) {
      const rows = await db.query.project.findMany({
        where: eq(project.userId, userId),
        orderBy: (p, { desc }) => desc(p.updatedAt),
      });

      return rows.map(toProject);
    },

    async get(userId: string, projectId: string) {
      const row = await assertOwnership(userId, projectId);
      return toProject(row);
    },

    async create(userId: string, data: { name: string; description?: string; color?: string; icon?: string }) {
      const [row] = await db
        .insert(project)
        .values({
          userId,
          name: data.name.trim(),
          description: data.description ?? null,
          color: data.color ?? null,
          icon: data.icon ?? null,
        })
        .returning();

      return toProject(row);
    },

    async update(
      userId: string,
      projectId: string,
      data: {
        name?: string;
        description?: string | null;
        color?: string | null;
        icon?: string | null;
        isArchived?: boolean;
      },
    ) {
      await assertOwnership(userId, projectId);

      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.name !== undefined) updates.name = data.name.trim();
      if (data.description !== undefined) updates.description = data.description;
      if (data.color !== undefined) updates.color = data.color;
      if (data.icon !== undefined) updates.icon = data.icon;
      if (data.isArchived !== undefined) updates.isArchived = data.isArchived;

      const [updated] = await db.update(project).set(updates).where(eq(project.id, projectId)).returning();
      return toProject(updated);
    },

    async remove(userId: string, projectId: string): Promise<void> {
      await assertOwnership(userId, projectId);
      await db.delete(project).where(eq(project.id, projectId));
    },
  };
}

export type ProjectService = ReturnType<typeof createProjectService>;
