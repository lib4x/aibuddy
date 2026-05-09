import { ipcMain } from "electron";

import {
  BOARD_TEMPLATE_LIST,
  type CreateBoardInput,
  type CreateCardInput,
  type MoveCardInput,
  type UpdateBoardInput,
  type UpdateCardInput,
} from "@zapvol/common";
import type { KanbanServiceInstance } from "@zapvol/backend";

const LOCAL_USER = "local-user";

export function registerKanbanHandlers(kanbanService: KanbanServiceInstance) {
  ipcMain.handle("kanban:listTemplates", async () => BOARD_TEMPLATE_LIST);

  ipcMain.handle("kanban:listBoards", async () => kanbanService.listBoards(LOCAL_USER));

  ipcMain.handle("kanban:getBoard", async (_event, boardId: string) =>
    kanbanService.getBoardDetail(LOCAL_USER, boardId),
  );

  ipcMain.handle("kanban:createBoard", async (_event, input: CreateBoardInput) =>
    kanbanService.createBoard(LOCAL_USER, input),
  );

  ipcMain.handle("kanban:updateBoard", async (_event, boardId: string, input: UpdateBoardInput) =>
    kanbanService.updateBoard(LOCAL_USER, boardId, input),
  );

  ipcMain.handle("kanban:removeBoard", async (_event, boardId: string) =>
    kanbanService.removeBoard(LOCAL_USER, boardId),
  );

  ipcMain.handle("kanban:createCard", async (_event, input: CreateCardInput) =>
    kanbanService.createCard(LOCAL_USER, input),
  );

  ipcMain.handle("kanban:updateCard", async (_event, cardId: string, input: UpdateCardInput) =>
    kanbanService.updateCard(LOCAL_USER, cardId, input),
  );

  ipcMain.handle("kanban:removeCard", async (_event, cardId: string) =>
    kanbanService.removeCard(LOCAL_USER, cardId),
  );

  ipcMain.handle("kanban:moveCard", async (_event, cardId: string, input: MoveCardInput) =>
    kanbanService.moveCard(LOCAL_USER, cardId, input),
  );
}
