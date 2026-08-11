import { HR_CANDIDATE_PIPELINE_TEMPLATE } from "@aibuddy/common";

import { getLogger } from "../logger";
import { spawnAgentTask, type BoardHooksRegistry, type CardMoveContext, type HookDeps } from "./kanban-hooks";

const log = getLogger("kanban-hooks-hr");

/**
 * Reference hook for the HR Candidate Pipeline.
 *
 * In a headhunting workflow, each board = one engagement (e.g. "VP Engineering
 * — ACME Corp"), each card = one candidate. The interesting state-transition
 * signals are at the end of the funnel:
 *
 * - `→ placed`: candidate just signed. Emit `kanban.milestone` log, then
 *   spawn a placement-closeout agent task (invoice the client, schedule 30/60/
 *   90-day check-ins, send thank-you / referral request).
 * - `→ declined`: candidate dropped out. Milestone log only — no follow-up.
 *
 * Other transitions (identified → first_touch → … → submitted) are pure
 * funnel movement and don't need hook side effects yet; if they ever do
 * (e.g. nudging the client when a candidate goes `submitted`), it's a
 * straight extension of this same shape.
 */
export function registerHrHooks(registry: BoardHooksRegistry, deps: HookDeps): void {
  const { taskService } = deps;

  registry.register(HR_CANDIDATE_PIPELINE_TEMPLATE.key, {
    async onCardMoved(ctx: CardMoveContext) {
      if (ctx.from === ctx.to) return;

      const currentCompany = pickStringField(ctx, "current_company");
      const currentTitle = pickStringField(ctx, "current_title");

      if (ctx.to === "placed") {
        log.info(
          "kanban.milestone",
          {
            templateKey: HR_CANDIDATE_PIPELINE_TEMPLATE.key,
            kind: "candidate_placed",
            cardId: ctx.card.id,
            boardId: ctx.board.id,
            userId: ctx.userId,
            from: ctx.from,
            candidate: ctx.card.title,
            engagement: ctx.board.name,
            currentCompany,
            currentTitle,
          },
          "Candidate placed",
        );

        if (taskService) {
          await spawnAgentTask({
            ctx,
            taskService,
            milestoneKind: "closeout_task_spawned",
            prompt: buildCloseoutPrompt(ctx, { currentCompany, currentTitle }),
          });
        }
        return;
      }

      if (ctx.to === "declined") {
        log.info(
          "kanban.milestone",
          {
            templateKey: HR_CANDIDATE_PIPELINE_TEMPLATE.key,
            kind: "candidate_declined",
            cardId: ctx.card.id,
            boardId: ctx.board.id,
            userId: ctx.userId,
            from: ctx.from,
            candidate: ctx.card.title,
            engagement: ctx.board.name,
          },
          "Candidate declined",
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

function buildCloseoutPrompt(
  ctx: CardMoveContext,
  fields: { currentCompany: string | null; currentTitle: string | null },
): string {
  const candidate = ctx.card.title;
  const fromLine = fields.currentCompany
    ? `Previously: ${fields.currentTitle ?? "—"} at ${fields.currentCompany}\n`
    : "";

  return [
    `**${candidate}** has just been placed in the **${ctx.board.name}** engagement.`,
    `Start the placement closeout workflow.`,
    "",
    `Engagement: ${ctx.board.name}`,
    `Candidate: ${candidate}`,
    `${fromLine}Source card: ${ctx.card.id} (board ${ctx.board.id})`,
    "",
    "Do the following, in order:",
    "1. Confirm the placement with the client and send the invoice per engagement terms",
    "2. Schedule 30-, 60-, and 90-day check-ins with both the client and the placed candidate",
    "3. Send a thank-you note to the client and ask whether they have related searches or referrals",
    "4. Update internal CRM / records so this candidate's status reflects the placement",
  ].join("\n");
}
