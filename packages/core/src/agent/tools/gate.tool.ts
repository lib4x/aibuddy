import { zodSchema } from "ai";

import { gateBaseConfig, gateInputSchema, type GateInput, type GateOutput } from "@aibuddy/common/tools/gate.tool";
import { defineTool } from "@aibuddy/tool";
import type { ServerToolConfig } from "@aibuddy/tool";

const GATE_TOOL_INSTRUCTIONS = `### Decision gates: \`gate\`

You own execution; the human owns judgment. Stop at a gate — never guess — when the
plan is ready for approval, when an action commits the user to something outside the
brief, or when members reach conflicting conclusions. Between gates, run to completion
without narrating.`;

const GATE_TOOL_DESCRIPTION = `Pause at a decision point and let the human choose how the run continues.

## When to Use

- \`plan\` — a plan (stages, owners, order) is drafted and needs approval before dispatch
- \`action\` — the next step commits the user to cost, an external party, or anything outside the agreed brief
- \`conflict\` — two members reached incompatible conclusions and the run cannot proceed on both

## Rules

- One decision per gate. If the human must decide two things, open two gates
- \`title\` states the decision, not the background — the plan / findings are already in the channel
- Order options by your recommendation, best first, and always give a way to stop
- Do NOT use for yes/no approval of a single dangerous action — that is \`confirm\`
- Do NOT use to gather missing facts — that is \`ask_user_question\``;

/**
 * HITL tool — no execute function. The decision arrives via `addToolOutput`
 * from the channel's input control (see app/tools/components/gate.tsx).
 */
export const gateServerConfig: ServerToolConfig<typeof gateInputSchema, GateOutput> = {
  ...gateBaseConfig,
  instructions: async () => GATE_TOOL_INSTRUCTIONS,
  createTools: async () => ({
    [gateBaseConfig.name]: defineTool({
      description: GATE_TOOL_DESCRIPTION,
      inputSchema: zodSchema(gateInputSchema),
    }),
  }),

  // 已决议的闸门 = 人的判断 → 压缩重建时归一化为 role=user 文本（见 normalize-parts），
  // 这样即使原始 tool part 被压缩掉，决定本身仍留在历史里，后续轮次不会推翻它。
  normalize: ({ input, output }) => {
    const chosen = (input as GateInput).options.find((o) => o.id === output.decision);
    const note = output.note ? ` — ${output.note}` : "";
    return `[Gate decided by user] ${(input as GateInput).title} → ${chosen?.label ?? output.decision}${note}`;
  },
};
