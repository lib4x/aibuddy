/**
 * Gate 工具 — 共享定义
 *
 * 决策闸门：agent 在「人必须拍板」的点上停下，把选项交给人，拿到决定后继续。
 * 与 `confirm` 的区别是二值 vs 多值——confirm 只问「做不做」，gate 问「怎么走」，
 * 因此计划审批、敏感动作选路、成员结论冲突这三类都落在 gate 上。
 */

import { z } from "zod";

import { TOOL_NAME_GATE } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

/** 闸门类别——决定图标与文案语域，不影响交互。 */
export const gateKindSchema = z.enum(["plan", "action", "conflict"]);

export const gateOptionSchema = z.object({
  id: z.string().min(1).describe("Stable identifier returned as the decision (e.g. 'approve', 'plan_b')"),
  label: z.string().min(1).describe("Short imperative label shown on the button (max ~8 words)"),
});

export const gateInputSchema = z.object({
  kind: gateKindSchema.describe("plan = approve a plan, action = choose how to act, conflict = resolve a disagreement"),
  title: z.string().min(1).describe("One sentence stating exactly what the human must decide."),
  options: z
    .array(gateOptionSchema)
    .min(2)
    .max(4)
    .describe("The ways forward. First entry is your recommendation. Always include a way to stop."),
});

export type GateKind = z.infer<typeof gateKindSchema>;
export type GateOption = z.infer<typeof gateOptionSchema>;
export type GateInput = z.infer<typeof gateInputSchema>;

export type GateOutput = {
  /** `id` of the chosen option. */
  decision: string;
  /** Optional human amendment — "approved, but do B first". */
  note?: string;
};

export const gateBaseConfig: BaseToolConfig<typeof gateInputSchema> = {
  name: TOOL_NAME_GATE,
  inputSchema: gateInputSchema,
};
