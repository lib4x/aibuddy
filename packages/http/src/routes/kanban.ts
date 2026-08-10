import { Hono } from "hono";

import {
  BOARD_TEMPLATE_LIST,
  createBoardSchema,
  createCardSchema,
  moveCardSchema,
  updateBoardSchema,
  updateCardSchema,
} from "@aibuddy/common";
import type { KanbanService } from "@aibuddy/backend";

import type { H } from "../h";
import type { AppEnv } from "../types";

export interface KanbanRouteDeps {
  h: H;
  /** Carries its per-template onCardMoved hooks — assembled at the composition root. */
  service: KanbanService;
}

export function createKanbanRoute({ h, service }: KanbanRouteDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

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
    h({ auth: true }, async ({ user }) => service.listBoards(user.id)),
  );

  // POST /api/kanban/boards
  app.post(
    "/boards",
    h({ auth: true, body: createBoardSchema, status: 201 }, async ({ user, body }) =>
      service.createBoard(user.id, body),
    ),
  );

  // GET /api/kanban/boards/:id  → { board, cards }
  app.get(
    "/boards/:id",
    h({ auth: true }, async ({ user, params }) => service.getBoardDetail(user.id, params.id)),
  );

  // PATCH /api/kanban/boards/:id
  app.patch(
    "/boards/:id",
    h({ auth: true, body: updateBoardSchema }, async ({ user, params, body }) =>
      service.updateBoard(user.id, params.id, body),
    ),
  );

  // DELETE /api/kanban/boards/:id
  app.delete(
    "/boards/:id",
    h({ auth: true }, async ({ user, params }) => service.removeBoard(user.id, params.id)),
  );

  // ── Cards ──

  // POST /api/kanban/cards
  app.post(
    "/cards",
    h({ auth: true, body: createCardSchema, status: 201 }, async ({ user, body }) => service.createCard(user.id, body)),
  );

  // PATCH /api/kanban/cards/:id
  app.patch(
    "/cards/:id",
    h({ auth: true, body: updateCardSchema }, async ({ user, params, body }) =>
      service.updateCard(user.id, params.id, body),
    ),
  );

  // DELETE /api/kanban/cards/:id
  app.delete(
    "/cards/:id",
    h({ auth: true }, async ({ user, params }) => service.removeCard(user.id, params.id)),
  );

  // POST /api/kanban/cards/:id/move — RPC verb (column transition + reorder)
  app.post(
    "/cards/:id/move",
    h({ auth: true, body: moveCardSchema }, async ({ user, params, body }) =>
      service.moveCard(user.id, params.id, body),
    ),
  );

  return app;
}
