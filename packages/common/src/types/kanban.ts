/**
 * 看板类型定义
 */

export interface KanbanBoard {
  id: string;
  name: string;
  description?: string | null;
  columns: KanbanColumn[];
  createdAt: number;
  updatedAt: number;
}

export interface KanbanColumn {
  id: string;
  boardId: string;
  name: string;
  color?: string | null;
  sortOrder: number;
  tasks: KanbanTask[];
}

export interface KanbanTask {
  id: string;
  columnId: string;
  title: string;
  description?: string | null;
  sortOrder: number;
  metadata?: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}
