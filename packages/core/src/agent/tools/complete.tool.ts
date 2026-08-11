import { zodSchema } from "ai";

import {
  completeBaseConfig,
  completeInputSchema,
  type Artifact,
  type CompleteOutput,
  type SkippedPath,
} from "@aibuddy/common/tools/complete.tool";
import { isPlanComplete } from "@aibuddy/common/tools/plan.tool";

import type { ISandbox } from "../../infra/sandbox";
import { getLogger } from "../../logger";
import type { DeliveryService } from "../../services/delivery-service";
import { teamServicesRegistry } from "../../services/team/team-registry";
import { defineTool } from "./define-tool";
import { skipCompaction } from "./tool-compact-helpers";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

const log = getLogger("complete-tool");

/**
 * Persist a successful delivery into the deliverables aggregation (materialize bytes + index).
 * Best-effort and awaited while the sandbox is still alive — a failure here must never break
 * the agent's delivery, so it is caught and logged, not thrown.
 */
async function recordDelivery(
  deliveryService: DeliveryService | undefined,
  input: {
    taskId: string;
    userId: string;
    summary: string;
    artifacts: Artifact[];
    sandbox: ISandbox;
    signal?: AbortSignal;
  },
): Promise<void> {
  if (!deliveryService || input.artifacts.length === 0) return;
  try {
    await deliveryService.recordDelivery({
      hostId: input.taskId,
      userId: input.userId,
      summary: input.summary,
      artifacts: input.artifacts.map((a) => ({ path: a.path, size: a.size, fsType: a.fsType })),
      sandbox: input.sandbox,
      signal: input.signal,
    });
  } catch (err) {
    log.error("delivery.record.failed", { taskId: input.taskId, err }, "failed to record delivery");
  }
}

const COMPLETE_TOOL_INSTRUCTIONS = `### Delivery: \`complete\`

Direct text responses do not need this tool — only use it when files are the primary deliverable.`;

const COMPLETE_TOOL_DESCRIPTION = `Deliver file-based artifacts to the user with structured tracking.

## When to Use

- Files are the primary deliverable (documents, reports, analysis, code)
- Task produces files users need to reference or share
- Deliverables with ongoing value that need structured tracking

## Rules

- Create files with \`write_file\` before calling this tool — the tool validates file paths, so non-existent files will be rejected
- If you declared a plan, advance through all stages before delivery — this ensures the deliverable is complete and verified
- \`summary\` is a brief conclusion (1-2 sentences): what you delivered and the single key takeaway. It is shown inline in the channel, so keep it scannable — the full write-up, findings lists, and detail belong in the delivered file, NOT in the summary

## Example

After creating files with \`write_file\`:
\`\`\`json
{
  "summary": "Competitive pricing analysis with 3 tiers. Includes market comparison data and margin projections.",
  "paths": [
    "/workspace/output/pricing-analysis.md",
    "/workspace/output/competitor-comparison.xlsx"
  ]
}
\`\`\``;

/**
 * Complete tool — delivers artifacts with sandbox file validation.
 *
 * Two execution branches:
 *   1. Generic subagent / main agent  — validate files against the local sandbox,
 *      return CompleteOutput as the stop-tool result.
 *   2. Team member (ctx.team?.memberId set) — members share the Lead's
 *      sandbox 1:1, so FileEntry.path returned by getFileInfo is already
 *      a workspace-absolute path that any teammate or the Lead can
 *      read_file verbatim. We store it as-is in artifactPaths.
 */
export const completeServerConfig: ServerToolConfig<typeof completeInputSchema, CompleteOutput> = {
  ...completeBaseConfig,
  instructions: async () => COMPLETE_TOOL_INSTRUCTIONS,
  // 交付物永不被单独压缩(shrink/drop)—— 显式 skip,不留"忘了定义 compact"的歧义。fold 仍会在它足够老时
  // 连它一起收进 summary(交付 path 由 summary 的 never-drop deliverable 规则保住);压缩层不擅自 drop。
  compact: () => skipCompaction,
  createTools: async ({ deliveryService }: ToolBuildDeps) => ({
    [completeBaseConfig.name]: defineTool({
      description: COMPLETE_TOOL_DESCRIPTION,
      inputSchema: zodSchema(completeInputSchema),
      execute: async ({ summary, paths }, { abortSignal, context }): Promise<CompleteOutput> => {
        // `context` (toolsContext) is wired by runAgentLoop for every in-loop tool, and ToolContext types
        // taskId / sandbox as required — access them directly. A missing context is a wiring bug that
        // should fail loud here, not silently return a bogus { taskId: "" } with delivery unvalidated.
        // Only `team` / `todos` / `plan` are genuinely optional fields (absent outside a team / when planning unused).
        const { taskId, sandbox } = context;

        // ── Team member branch ─────────────────────────────────────
        // Path translation + coordinator notification. The member's stream
        // continues afterward (prepareStep decides whether to end the turn);
        // this is NOT a stop-tool in the team context.
        const memberId = context.team?.memberId;
        const memberName = context.team?.memberName;
        const teamId = context.team?.teamId;

        if (memberId && memberName && teamId) {
          const { coordinator } = teamServicesRegistry.get();

          const task = await coordinator.getInProgressTaskForMember(teamId, memberId);
          if (!task) {
            // Member called complete without an in_progress task. Surface clearly so
            // the LLM can correct itself (end the turn instead of retrying).
            return {
              taskId,
              blocked:
                "You called `complete` but have no in_progress task. Either your task is still blocked on an " +
                "upstream member, or you already completed it. End your turn with a brief status note.",
            };
          }

          // Validate each path through the shared sandbox. FileEntry.path
          // is the workspace-absolute path of the actual file — that's
          // exactly what we store so the Lead / other members can
          // read_file it verbatim.
          const artifacts: Artifact[] = [];
          const skipped: SkippedPath[] = [];
          await Promise.all(
            (paths ?? []).map(async (p) => {
              try {
                const info = await sandbox.getFileInfo(p, { signal: abortSignal });
                if (info) {
                  artifacts.push({
                    path: info.path,
                    size: info.size ?? 0,
                    fsType: info.type,
                    modifiedAt: info.modifiedAt?.toISOString(),
                  });
                } else {
                  skipped.push({ path: p, reason: "file not found" });
                }
              } catch {
                skipped.push({ path: p, reason: "cannot stat file" });
              }
            }),
          );

          // Record completion in coordinator — emits task_completed, refreshes
          // downstream task statuses, wakes downstream members via wake-bridge.
          await coordinator.completeTask(task.id, {
            summary,
            artifactPaths: artifacts.map((a) => a.path),
          });

          await recordDelivery(deliveryService, {
            taskId,
            userId: context.userId,
            summary,
            artifacts,
            sandbox,
            signal: abortSignal,
          });

          return {
            taskId,
            ...(artifacts.length > 0 && { artifacts }),
            ...(skipped.length > 0 && { skipped }),
          };
        }

        // ── Generic subagent / main agent branch ───────────────────

        // Block delivery if either planning system is still unfinished (classic todos or metronome plan)
        const pendingTodos = context.todos?.filter((t) => t.status !== "done").map((t) => t.content) ?? [];
        const pendingStages = isPlanComplete(context.plan)
          ? []
          : context.plan!.stages.filter((s) => s.status !== "done").map((s) => s.content);
        const pending = [...pendingTodos, ...pendingStages];
        if (pending.length > 0) {
          return {
            taskId,
            blocked: `Cannot deliver: ${pending.length} stage(s) not done yet: ${pending.join(", ")}. Finish them first.`,
          };
        }

        if (!paths?.length) {
          return { taskId };
        }

        const artifacts: Artifact[] = [];
        const skipped: SkippedPath[] = [];

        await Promise.all(
          paths.map(async (p) => {
            try {
              const info = await sandbox.getFileInfo(p, { signal: abortSignal });
              if (info) {
                // Store the resolved workspace-absolute path (info.path), not the
                // raw input `p` — the parent reads artifacts verbatim, so they must
                // be absolute (matches the team-member branch above).
                artifacts.push({
                  path: info.path,
                  size: info.size ?? 0,
                  fsType: info.type,
                  modifiedAt: info.modifiedAt?.toISOString(),
                });
              } else {
                skipped.push({ path: p, reason: "文件不存在" });
              }
            } catch {
              skipped.push({ path: p, reason: "无法获取文件信息" });
            }
          }),
        );

        await recordDelivery(deliveryService, {
          taskId,
          userId: context.userId,
          summary,
          artifacts,
          sandbox,
          signal: abortSignal,
        });

        return {
          taskId,
          ...(artifacts.length > 0 && { artifacts }),
          ...(skipped.length > 0 && { skipped }),
        };
      },
    }),
  }),
};
