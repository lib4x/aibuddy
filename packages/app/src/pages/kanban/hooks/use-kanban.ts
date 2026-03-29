import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { kanbanService } from "../data";
import type { Board } from "../types";

const BOARDS_KEY = ["kanban", "boards"] as const;
const MEMBERS_KEY = ["kanban", "members"] as const;
const LABELS_KEY = ["kanban", "labels"] as const;

// mock userId
const USER_ID = "local";

// ── Queries ──

export function useKanbanBoards() {
  return useQuery({
    queryKey: BOARDS_KEY,
    queryFn: () => kanbanService.listBoards(USER_ID),
  });
}

export function useKanbanMembers() {
  return useQuery({
    queryKey: MEMBERS_KEY,
    queryFn: () => kanbanService.listMembers(USER_ID),
  });
}

export function useKanbanLabels() {
  return useQuery({
    queryKey: LABELS_KEY,
    queryFn: () => kanbanService.listLabels(USER_ID),
  });
}

// ── Board Mutations ──

export function useCreateBoard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof kanbanService.createBoard>[1]) => kanbanService.createBoard(USER_ID, input),
    onSuccess: (newBoard) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => (old ? [...old, newBoard] : [newBoard]));
    },
  });
}

export function useUpdateBoard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ boardId, updates }: { boardId: string; updates: Parameters<typeof kanbanService.updateBoard>[2] }) =>
      kanbanService.updateBoard(boardId, USER_ID, updates),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}

export function useDeleteBoard() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (boardId: string) => kanbanService.deleteBoard(boardId, USER_ID),
    onSuccess: (_, boardId) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.filter((b) => b.id !== boardId));
    },
  });
}

// ── Column Mutations (return updated Board) ──

export function useCreateColumn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ boardId, input }: { boardId: string; input: Parameters<typeof kanbanService.createColumn>[2] }) =>
      kanbanService.createColumn(boardId, USER_ID, input),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}

export function useUpdateColumn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      boardId,
      columnId,
      updates,
    }: {
      boardId: string;
      columnId: string;
      updates: Parameters<typeof kanbanService.updateColumn>[3];
    }) => kanbanService.updateColumn(boardId, columnId, USER_ID, updates),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}

export function useDeleteColumn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ boardId, columnId }: { boardId: string; columnId: string }) =>
      kanbanService.deleteColumn(boardId, columnId, USER_ID),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}

export function useReorderColumns() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ boardId, columnIds }: { boardId: string; columnIds: string[] }) =>
      kanbanService.reorderColumns(boardId, USER_ID, columnIds),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}

// ── Task Mutations (return updated Board) ──

export function useCreateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      boardId,
      columnId,
      input,
    }: {
      boardId: string;
      columnId: string;
      input: Parameters<typeof kanbanService.createTask>[3];
    }) => kanbanService.createTask(boardId, columnId, USER_ID, input),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}

export function useUpdateTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      boardId,
      taskId,
      updates,
    }: {
      boardId: string;
      taskId: string;
      updates: Parameters<typeof kanbanService.updateTask>[3];
    }) => kanbanService.updateTask(boardId, taskId, USER_ID, updates),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}

export function useDeleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ boardId, taskId }: { boardId: string; taskId: string }) =>
      kanbanService.deleteTask(boardId, taskId, USER_ID),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}

export function useMoveTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      boardId,
      taskId,
      targetColumnId,
      position,
    }: {
      boardId: string;
      taskId: string;
      targetColumnId: string;
      position: number;
    }) => kanbanService.moveTask(boardId, taskId, USER_ID, targetColumnId, position),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}

export function useReorderTasks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ boardId, columnId, taskIds }: { boardId: string; columnId: string; taskIds: string[] }) =>
      kanbanService.reorderTasks(boardId, columnId, USER_ID, taskIds),
    onSuccess: (updated) => {
      qc.setQueryData<Board[]>(BOARDS_KEY, (old) => old?.map((b) => (b.id === updated.id ? updated : b)));
    },
  });
}
