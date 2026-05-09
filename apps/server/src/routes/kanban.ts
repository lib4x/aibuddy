import { Hono } from "hono";

import {
  BOARD_TEMPLATE_LIST,
  createBoardSchema,
  createCardSchema,
  moveCardSchema,
  updateBoardSchema,
  updateCardSchema,
} from "@zapvol/common";
import { createKanbanService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createKanbanRepository } from "@/repositories/kanban-repository";

const log = createLogger("kanban");
const app = new Hono<AppEnv>();
const kanbanService = createKanbanService(createKanbanRepository(db), log);

// ── Templates ──

// GET /api/kanban/templates — built-in templates the client can pick from.
app.get(
  "/templates",
  h({ auth: true }, async () => BOARD_TEMPLATE_LIST),
);

// ── Boards ──

// GET /api/kanban/boards
app.get(
  "/boards",
  h({ auth: true }, async ({ user }) => kanbanService.listBoards(user.id)),
);

// POST /api/kanban/boards
app.post(
  "/boards",
  h({ auth: true, body: createBoardSchema, status: 201 }, async ({ user, body }) =>
    kanbanService.createBoard(user.id, body),
  ),
);

// GET /api/kanban/boards/:id  → { board, cards }
app.get(
  "/boards/:id",
  h({ auth: true }, async ({ user, params }) => kanbanService.getBoardDetail(user.id, params.id)),
);

// PATCH /api/kanban/boards/:id
app.patch(
  "/boards/:id",
  h({ auth: true, body: updateBoardSchema }, async ({ user, params, body }) =>
    kanbanService.updateBoard(user.id, params.id, body),
  ),
);

// DELETE /api/kanban/boards/:id
app.delete(
  "/boards/:id",
  h({ auth: true }, async ({ user, params }) => kanbanService.removeBoard(user.id, params.id)),
);

// ── Cards ──

// POST /api/kanban/cards
app.post(
  "/cards",
  h({ auth: true, body: createCardSchema, status: 201 }, async ({ user, body }) =>
    kanbanService.createCard(user.id, body),
  ),
);

// PATCH /api/kanban/cards/:id
app.patch(
  "/cards/:id",
  h({ auth: true, body: updateCardSchema }, async ({ user, params, body }) =>
    kanbanService.updateCard(user.id, params.id, body),
  ),
);

// DELETE /api/kanban/cards/:id
app.delete(
  "/cards/:id",
  h({ auth: true }, async ({ user, params }) => kanbanService.removeCard(user.id, params.id)),
);

// POST /api/kanban/cards/:id/move — RPC verb (column transition + reorder)
app.post(
  "/cards/:id/move",
  h({ auth: true, body: moveCardSchema }, async ({ user, params, body }) =>
    kanbanService.moveCard(user.id, params.id, body),
  ),
);

export default app;
