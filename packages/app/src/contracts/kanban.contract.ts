/**
 * Kanban service contract — currently unused (kanban uses local mock data).
 * Types defined locally until kanban has a real backend.
 */

/* eslint-disable @typescript-eslint/no-empty-object-type */
interface Board {
  id: string;
  [key: string]: unknown;
}
interface Member {
  uid: string;
  name: string;
}
interface Label {
  id: string;
  text: string;
}

export interface KanbanService {
  listBoards(userId: string): Promise<Board[]>;
  getBoard(boardId: string, userId: string): Promise<Board | null>;
  createBoard(userId: string, input: Record<string, unknown>): Promise<Board>;
  updateBoard(boardId: string, userId: string, updates: Record<string, unknown>): Promise<Board>;
  deleteBoard(boardId: string, userId: string): Promise<void>;
  createColumn(boardId: string, userId: string, input: Record<string, unknown>): Promise<Board>;
  updateColumn(boardId: string, columnId: string, userId: string, updates: Record<string, unknown>): Promise<Board>;
  deleteColumn(boardId: string, columnId: string, userId: string): Promise<Board>;
  reorderColumns(boardId: string, userId: string, columnIds: string[]): Promise<Board>;
  createTask(boardId: string, columnId: string, userId: string, input: Record<string, unknown>): Promise<Board>;
  updateTask(boardId: string, taskId: string, userId: string, updates: Record<string, unknown>): Promise<Board>;
  deleteTask(boardId: string, taskId: string, userId: string): Promise<Board>;
  moveTask(boardId: string, taskId: string, userId: string, targetColumnId: string, position: number): Promise<Board>;
  reorderTasks(boardId: string, columnId: string, userId: string, taskIds: string[]): Promise<Board>;
  listMembers(userId: string): Promise<Member[]>;
  listLabels(userId: string): Promise<Label[]>;
}
