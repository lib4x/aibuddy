/**
 * Reflect 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_REFLECT } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const reflectInputSchema = z.object({
  thoughts: z.string().describe("Your detailed reflection on progress, findings, gaps, and next steps"),
});

export type ReflectInput = z.infer<typeof reflectInputSchema>;

/**
 * reflect 的思考内容已作为 tool-call 入参进入历史,且前端按工具名分发、只渲染
 * `part.input.thoughts`;output 无需回带 `thoughts`(否则同一段反思在上下文里出现两遍,
 * 每一步持续翻倍其 token 足迹)。服务端不产生任何新信息,故 output 仅为最小成功标记。
 */
export type ReflectOutput = {
  acknowledged: true;
};

export const reflectBaseConfig: BaseToolConfig<typeof reflectInputSchema> = {
  name: TOOL_NAME_REFLECT,
  inputSchema: reflectInputSchema,
};
