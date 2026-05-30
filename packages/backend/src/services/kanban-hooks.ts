import type { KanbanBoard, KanbanCard, ZapvolMessage } from "@zapvol/common";

import type { Logger } from "../logger";
import type { TaskService } from "./task-service";

/**
 * Services available to per-vertical hook factories. Each `register{Vertical}Hooks`
 * destructures what it needs; absent services are skipped silently inside the
 * hook (early environments, tests, builds with the dependency disabled).
 *
 * Keep this surface minimal: services that only one hook ever uses belong as
 * that hook's local arg, not here. Add a member when a second hook needs the
 * same capability — that's the signal it's actually cross-cutting.
 */
export interface HookDeps {
  log: Logger;
  /** Spawning follow-up agent tasks (e.g. Sales closed_won → onboarding task). */
  taskService?: TaskService;
}

/**
 * Context handed to every `onCardMoved` hook. Carries the post-move state —
 * the card has already been persisted with the new column value when the hook
 * fires.
 */
export interface CardMoveContext {
  board: KanbanBoard;
  /** The card AFTER the move (its `values[columnFieldKey]` already equals `to`). */
  card: KanbanCard;
  /** Previous column value; `null` if the card had no value for the column field before. */
  from: string | null;
  /** New column value. */
  to: string;
  userId: string;
}

export interface BoardHooks {
  /**
   * Fired by `kanban-service.moveCard` after a successful persist + reindex.
   * Hooks MUST be idempotent — the same `(card.id, to)` may fire more than
   * once (re-run, replay). Hooks MUST NOT throw out — the move already
   * succeeded; failures get logged and swallowed by the registry.
   */
  onCardMoved?: (ctx: CardMoveContext) => Promise<void> | void;
}

/**
 * Per-`templateKey` hook registry. Each template owns at most one
 * `BoardHooks` entry (multiple side effects compose inside the hook itself).
 *
 * The registry is created once at the composition root and injected into
 * `createKanbanService`. Routes / handlers never touch it directly.
 */
export interface BoardHooksRegistry {
  register(templateKey: string, hooks: BoardHooks): void;
  /**
   * Run any registered hook for the move. Catches and logs all errors so a
   * broken hook never breaks the move.
   */
  fireCardMoved(ctx: CardMoveContext): void;
}

export function createBoardHooksRegistry(log: Logger): BoardHooksRegistry {
  const byTemplate = new Map<string, BoardHooks>();

  return {
    register(templateKey, hooks) {
      if (byTemplate.has(templateKey)) {
        log.warn("kanban.hooks.duplicate", { templateKey });
      }
      byTemplate.set(templateKey, hooks);
    },

    fireCardMoved(ctx) {
      if (!ctx.board.templateKey) return; // user-customized boards: no hooks
      const hooks = byTemplate.get(ctx.board.templateKey);
      if (!hooks?.onCardMoved) return;

      // Fire-and-forget. The move already succeeded; we never propagate
      // hook errors back to the caller. Returning Promise<void> | void
      // lets sync hooks stay sync without awaiting.
      try {
        const ret = hooks.onCardMoved(ctx);
        if (ret && typeof ret === "object" && "catch" in ret) {
          void ret.catch((err: unknown) => {
            log.error("kanban.hook.failed", { templateKey: ctx.board.templateKey, err }, "onCardMoved threw async");
          });
        }
      } catch (err) {
        log.error("kanban.hook.failed", { templateKey: ctx.board.templateKey, err }, "onCardMoved threw sync");
      }
    },
  };
}

// ── Shared helpers for hook authors ──

export interface SpawnAgentTaskInput {
  ctx: CardMoveContext;
  taskService: NonNullable<HookDeps["taskService"]>;
  log: Logger;
  /** Discriminator written into the success log entry's `kind` field. */
  milestoneKind: string;
  /** Pre-built prompt — the vertical hook bakes its domain context in. */
  prompt: string;
}

/**
 * Spawn an agent task from inside a per-vertical hook. Encapsulates the
 * task-creation mechanics (message envelope, success log shape, error
 * swallowing) so every vertical's `onCardMoved` only has to decide WHEN to
 * fire and WHAT prompt to seed.
 *
 * Caller responsibilities:
 * - Gate on the column transition (only call when you actually want a task)
 * - Bake all vertical-specific context into `prompt`
 * - Pass a stable, descriptive `milestoneKind` for observability
 *
 * Errors are caught and logged here — never re-thrown. The move has already
 * succeeded and the registry's outer catch is the last line of defense; this
 * helper logs the specific failure mode (task service rejected) at error level
 * so operators have a stable signal to grep on.
 */
export async function spawnAgentTask({
  ctx,
  taskService,
  log,
  milestoneKind,
  prompt,
}: SpawnAgentTaskInput): Promise<void> {
  const message: ZapvolMessage = {
    id: crypto.randomUUID(),
    role: "user",
    parts: [{ type: "text", text: prompt }],
  };
  try {
    const created = await taskService.create(ctx.userId, { message });
    log.info(
      "kanban.milestone",
      {
        templateKey: ctx.board.templateKey,
        kind: milestoneKind,
        cardId: ctx.card.id,
        boardId: ctx.board.id,
        userId: ctx.userId,
        taskId: created.task.id,
      },
      "Agent task spawned",
    );
  } catch (err) {
    log.error(
      "kanban.hook.task_spawn_failed",
      {
        templateKey: ctx.board.templateKey,
        cardId: ctx.card.id,
        boardId: ctx.board.id,
        milestoneKind,
        err,
      },
      "Could not spawn agent task; operator should retry manually",
    );
  }
}
