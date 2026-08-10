import type { Project } from "@aibuddy/common";

export interface ProjectRepository {
  list(userId: string): Promise<Project[]>;
  get(userId: string, projectId: string): Promise<Project | null>;
  create(userId: string, data: { name: string; description?: string; color?: string; icon?: string }): Promise<Project>;
  update(
    projectId: string,
    data: {
      name?: string;
      description?: string | null;
      color?: string | null;
      icon?: string | null;
      isArchived?: boolean;
    },
  ): Promise<Project>;
  remove(projectId: string): Promise<void>;
}
