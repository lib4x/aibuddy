/**
 * 项目类型定义
 */

export interface Project {
  id: string;
  name: string;
  description?: string | null;
  color?: string | null;
  icon?: string | null;
  isArchived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectDetail {
  id: string;
  userId: string;
  name: string;
  description?: string | null;
  color?: string | null;
  icon?: string | null;
  isArchived: boolean;
  createdAt: number;
  updatedAt: number;
}
