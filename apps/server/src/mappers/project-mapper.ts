import type { project } from "@/db/schemas";

type ProjectRow = typeof project.$inferSelect;

// ---- DB → API ----

export function toProject(row: ProjectRow) {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? null,
    color: row.color ?? null,
    icon: row.icon ?? null,
    isArchived: row.isArchived,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}
