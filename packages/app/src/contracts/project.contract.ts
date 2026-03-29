import type { Project } from "@zapvol/common";

export interface ProjectService {
  list(): Promise<Project[]>;
  get(id: string): Promise<Project>;
  create(data: { name: string; description?: string; color?: string; icon?: string }): Promise<Project>;
  update(
    id: string,
    data: {
      name?: string;
      description?: string | null;
      color?: string | null;
      icon?: string | null;
      isArchived?: boolean;
    },
  ): Promise<Project>;
  remove(id: string): Promise<void>;
}
