/**
 * view_turn tool — escape hatch.
 *
 * Lets the agent recall the full raw messages of a past turn when the
 * decision context summary lacks the exact details it needs (precise tool
 * output values, specific reasoning chain). Most decisions should be made
 * from the decision context block at the head of the prefix; this tool is
 * the explicit way out when the summary isn't enough.
 *
 * Naming aligned with `view_skill` —— `view_*` = "fetch already-stored
 * content by id". The agent learns the pattern from one tool, applies it
 * to the other.
 *
 * Gating: only registered when `context.toolDeps.compactionRepo` is wired
 * (active). When compactionRepo is absent, this tool is
 * absent from the agent's view entirely.
 *
 * See `.claude/design/compaction-log.md` §3.3.
 */

import { tool, zodSchema } from "ai";
import { z } from "zod";

import type { ZapvolContext } from "../context";
import type { ServerToolConfig } from "./types";

// ============================================================================
// Tool prompt — describes the tool to the agent.
// ============================================================================

const VIEW_TURN_TOOL_DESCRIPTION = `\
Retrieve the full raw messages of a specific past turn (the user message + assistant message + all tool calls/results in that turn).

## When to use

- The Task Context summary's "Resources Already Examined" lists a resource with an anchor (e.g. \`file:/src/auth.ts (view_turn(a5_id))\`) and you need the EXACT tool output value or message content from that turn — not the summary's gist.
- You need to verify a fact in the Task Context against the original source.
- An anchor (\`view_turn(...)\`) points to a turn whose full content would help your next step.

## When NOT to use

- For information already in the Task Context block at the head of the prefix — re-read that block, don't re-fetch.
- For files / resources — use \`read_file\` (or its equivalent in your tool set), not view_turn.
- Speculatively — only call view_turn when the Task Context is genuinely insufficient. Most decisions should be made from the summary; this tool is an escape hatch.

## Input

- \`assistantId\` — the assistant message id of the turn to view. The Task Context's "Resources Already Examined" lists these ids as \`view_turn(<assistantId>)\` anchors.

## Output

\`messages\` — array of user + assistant messages constituting that turn, with full parts (text, tool calls, tool results).
Or \`error\` — when the turn doesn't exist (e.g. assistant message was deleted).`;

const VIEW_TURN_PARTIAL_INSTRUCTIONS = `### Turn recall: \`view_turn\`

The Task Context block above summarizes past turns. Its "Resources Already Examined" entries carry a \`view_turn(<assistantId>)\` anchor. When the summary is insufficient — you need an exact tool result or the precise content of a turn that was folded away — call \`view_turn(assistantId)\` with that anchor id.

Treat this as an escape hatch, not a default. Most decisions should be made from the Task Context alone.`;

// ============================================================================
// Tool input/output schemas
// ============================================================================

const viewTurnInputSchema = z.object({
  assistantId: z
    .string()
    .min(1)
    .describe(
      "The assistant message id of the turn to view — taken from a Task Context anchor like 'view_turn(a5_id)'.",
    ),
});

type ViewTurnInput = z.infer<typeof viewTurnInputSchema>;

interface ViewTurnSuccess {
  messages: unknown[]; // ZapvolMessage[] — leaving as unknown[] at the boundary so the LLM-facing JSON shape is stable
}
interface ViewTurnError {
  error: string;
}
type ViewTurnOutput = ViewTurnSuccess | ViewTurnError;

// ============================================================================
// ServerToolConfig
// ============================================================================

export const viewTurnServerConfig: ServerToolConfig<typeof viewTurnInputSchema, ViewTurnOutput> = {
  name: "view_turn",
  inputSchema: viewTurnInputSchema,

  prompt: async (context: ZapvolContext) => {
    // Only inject the partial when the tool is actually available — keeps the
    // system prompt symmetric with the tool surface.
    if (!context.toolDeps.compactionRepo) return "";
    return VIEW_TURN_PARTIAL_INSTRUCTIONS;
  },

  createTools: async (context: ZapvolContext) => {
    const repo = context.toolDeps.compactionRepo;
    if (!repo) return {};

    const t = tool({
      description: VIEW_TURN_TOOL_DESCRIPTION,
      inputSchema: zodSchema(viewTurnInputSchema),
      execute: async (input: ViewTurnInput): Promise<ViewTurnOutput> => {
        const { assistantId } = input;
        try {
          const messages = await repo.findTurnMessages(context.taskId, assistantId);
          if (!messages) {
            return {
              error: `Turn with assistantId="${assistantId}" not found. It may have been deleted, or the id is stale — check the decision context anchors for valid ids.`,
            };
          }
          return { messages };
        } catch (err) {
          // Tool execute never throws — agent loop breaks otherwise. Surface
          // failures as an error result so compaction can reduce the call.
          const message = err instanceof Error ? err.message : String(err);
          return { error: `view_turn failed: ${message}` };
        }
      },
    });

    return { view_turn: t };
  },
};
