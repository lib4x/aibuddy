import { SALES_DEAL_PIPELINE_TEMPLATE } from "@aibuddy/common";

import { getLogger } from "../logger";
import { spawnAgentTask, type BoardHooksRegistry, type CardMoveContext, type HookDeps } from "./kanban-hooks";

const log = getLogger("kanban-hooks-sales");

/**
 * Reference hook for the Sales Deal Pipeline.
 *
 * Side effects on column transitions:
 * - `→ closed_won`: emit `kanban.milestone` log, then spawn an onboarding
 *   agent task seeded with deal context (account, deal value, card link).
 *   Task creation goes through the shared `spawnAgentTask` helper.
 * - `→ closed_lost`: emit `kanban.milestone` log only — no follow-up task.
 *
 * Idempotency note: a card moved into `closed_won` twice (UI race, re-run)
 * will spawn TWO tasks. Tighter dedup requires `(boardId, cardId)` indexing
 * on tasks — defer until duplicates show up as a real complaint.
 */
export function registerSalesHooks(registry: BoardHooksRegistry, deps: HookDeps): void {
  const { taskService } = deps;

  registry.register(SALES_DEAL_PIPELINE_TEMPLATE.key, {
    async onCardMoved(ctx: CardMoveContext) {
      // Same-column reorders aren't transitions.
      if (ctx.from === ctx.to) return;

      const account = pickStringField(ctx, "account");
      const dealValueCents = pickNumberField(ctx, "deal_value");

      if (ctx.to === "closed_won") {
        log.info(
          "kanban.milestone",
          {
            templateKey: SALES_DEAL_PIPELINE_TEMPLATE.key,
            kind: "deal_won",
            cardId: ctx.card.id,
            boardId: ctx.board.id,
            userId: ctx.userId,
            from: ctx.from,
            account,
            dealValueCents,
          },
          "Deal won",
        );

        if (taskService) {
          await spawnAgentTask({
            ctx,
            taskService,
            milestoneKind: "onboarding_task_spawned",
            prompt: buildOnboardingPrompt(ctx, { account, dealValueCents }),
          });
        }
        return;
      }

      if (ctx.to === "closed_lost") {
        log.info(
          "kanban.milestone",
          {
            templateKey: SALES_DEAL_PIPELINE_TEMPLATE.key,
            kind: "deal_lost",
            cardId: ctx.card.id,
            boardId: ctx.board.id,
            userId: ctx.userId,
            from: ctx.from,
            account,
            dealValueCents,
          },
          "Deal lost",
        );
        return;
      }
    },
  });
}

// ── Internal helpers ──

function pickStringField(ctx: CardMoveContext, key: string): string | null {
  const v = ctx.card.values[key];
  return typeof v === "string" && v.length > 0 ? v : null;
}

function pickNumberField(ctx: CardMoveContext, key: string): number | null {
  const v = ctx.card.values[key];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function buildOnboardingPrompt(
  ctx: CardMoveContext,
  fields: { account: string | null; dealValueCents: number | null },
): string {
  const accountName = fields.account ?? "the new customer";
  const valueLine =
    fields.dealValueCents !== null
      ? `Deal value: ${(fields.dealValueCents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })}\n`
      : "";

  return [
    `A new customer just signed: **${accountName}**. Kick off their onboarding.`,
    "",
    `Deal title: ${ctx.card.title}`,
    `${valueLine}Source card: ${ctx.card.id} (board ${ctx.board.id})`,
    "",
    "Start the customer onboarding workflow: confirm contract details, schedule a kickoff,",
    "provision their workspace, send the welcome email, and seed the first set of onboarding milestones.",
  ].join("\n");
}
