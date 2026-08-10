import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type {
  CreateBoardInput,
  CreateCardInput,
  MoveCardInput,
  UpdateBoardInput,
  UpdateCardInput,
} from "@aibuddy/common";

import { useKanbanClient } from "../../context/service-context";

// ── Query keys ──
const KEY_TEMPLATES = ["kanban", "templates"] as const;
const KEY_BOARDS = ["kanban", "boards"] as const;
const keyBoard = (boardId: string) => ["kanban", "board", boardId] as const;

// ── Templates ──

export function useBoardTemplateList() {
  const kanban = useKanbanClient();
  return useQuery({
    queryKey: KEY_TEMPLATES,
    queryFn: () => kanban.listTemplates(),
    staleTime: Number.POSITIVE_INFINITY, // templates are compile-time constants
  });
}

// ── Boards ──

export function useBoardList() {
  const kanban = useKanbanClient();
  return useQuery({
    queryKey: KEY_BOARDS,
    queryFn: () => kanban.listBoards(),
  });
}

export function useBoardDetail(boardId: string | undefined) {
  const kanban = useKanbanClient();
  return useQuery({
    queryKey: boardId ? keyBoard(boardId) : ["kanban", "board", "_none_"],
    queryFn: () => kanban.getBoard(boardId as string),
    enabled: !!boardId,
  });
}

export function useCreateBoard() {
  const kanban = useKanbanClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateBoardInput) => kanban.createBoard(input),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: KEY_BOARDS });
    },
  });
}

export function useUpdateBoard() {
  const kanban = useKanbanClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ boardId, input }: { boardId: string; input: UpdateBoardInput }) =>
      kanban.updateBoard(boardId, input),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: KEY_BOARDS });
      void qc.invalidateQueries({ queryKey: keyBoard(vars.boardId) });
    },
  });
}

export function useRemoveBoard() {
  const kanban = useKanbanClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (boardId: string) => kanban.removeBoard(boardId),
    onSuccess: (_data, boardId) => {
      void qc.invalidateQueries({ queryKey: KEY_BOARDS });
      void qc.removeQueries({ queryKey: keyBoard(boardId) });
    },
  });
}

// ── Cards ──

export function useCreateCard() {
  const kanban = useKanbanClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateCardInput) => kanban.createCard(input),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: keyBoard(vars.boardId) });
    },
  });
}

export function useUpdateCard() {
  const kanban = useKanbanClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ cardId, input }: { cardId: string; input: UpdateCardInput }) => kanban.updateCard(cardId, input),
    onSuccess: (card) => {
      void qc.invalidateQueries({ queryKey: keyBoard(card.boardId) });
    },
  });
}

export function useRemoveCard() {
  const kanban = useKanbanClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ cardId }: { cardId: string; boardId: string }) => kanban.removeCard(cardId),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: keyBoard(vars.boardId) });
    },
  });
}

export function useMoveCard() {
  const kanban = useKanbanClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ cardId, input }: { cardId: string; input: MoveCardInput }) => kanban.moveCard(cardId, input),
    onSuccess: (card) => {
      void qc.invalidateQueries({ queryKey: keyBoard(card.boardId) });
    },
  });
}
