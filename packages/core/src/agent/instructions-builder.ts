import type { LanguageModel, SystemModelMessage } from "ai";

import { renderTemplate, TOOL_NAME_MEMORY } from "@aibuddy/common";
import { createCachedInstructions } from "@aibuddy/ai";
import { MEMORY_PARTIAL } from "@aibuddy/memory";
import type { ToolBuildDeps } from "@aibuddy/tool";

import type { RuntimeContext } from "./context";
import { TOOL_INSTRUCTIONS_PARTIAL } from "./prompts/partials";
import { toolRegistry } from "./tools";

/**
 * Environment 段 —— 每次调用 date / sandbox.summary 都可能变,是 system prompt里最不稳定的部分。
 * build() 中固定排在最后 [4],否则会把前面所有稳定段的 cache prefix 拉脏,Anthropic prompt cache 全部失效。
 */
function buildEnvironmentSection(context: RuntimeContext): string {
  const now = context.time ?? new Date();
  const date = now.toISOString().split("T")[0];
  const timezone = context.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;

  const lines = ["## Execution Environment", "", `- **Current Date:** ${date}`, `- **Timezone:** ${timezone}`];

  const { summary, workspace } = context.sandbox;
  if (summary?.runtime) lines.push(`- **Runtime:** ${summary.runtime}`);
  if (workspace) lines.push(`- **Workspace Root:** ${workspace} (always use absolute paths, never relative)`);
  if (summary?.platform) lines.push(`- **Platform:** ${summary.platform}`);

  return lines.join("\n");
}

export interface BuildInstructionsParams {
  context: RuntimeContext;
  toolKeys: readonly string[];
  /**
   * agent 的完整宪法(核心系统段 + agent 自身 instructions),由调用方经
   * `buildAgentInstructions` 拼好传入。作为系统 prompt 的第一段 [1],是最稳定的
   * cache prefix —— 一个 task 生命周期内不变,不要往里塞跨 turn 变化的内容。
   */
  instructions: string;
  /** 构造期注入依赖(转发给各 tool 的 prompt();见 ToolBuildDeps)。 */
  deps: ToolBuildDeps;
  /** 用户 memory 内容(从 Memory service 读)。可选 —— 例如 subagent 不注入 memory。 */
  memory?: string;
}

/**
 * Instructions Builder —— 动态拼装 agent 的系统 instructions(system prompt 那一半;对话消息由
 * compaction 的 buildTurnInput 另行构建)。
 *
 * 拼装顺序(从 cache-稳定 到 cache-易变,等价于 Anthropic prompt cache 的 prefix 顺序):
 *   [1]   Base Instructions   — 调用方经 buildAgentInstructions 拼好的完整宪法;一个 task 内稳定
 *   [2]   Tool Instructions   — 由 toolKeys 决定;一个 task 内稳定
 *   [3]   Memory              — 用户 memory;同一 turn 内稳定
 *   [4]   Environment         — date / timezone / sandbox 摘要;每次都可能变
 *
 * 改动这个顺序前先想 cache 命中率 —— 把 [4] 之外的内容挪到 [4] 之后,前面所有段的
 * cache prefix 都会作废。
 *
 * 返回 string 或 SystemModelMessage[](后者带 Anthropic cache_control marker)。
 */
export const instructionsBuilder = {
  async build(
    params: BuildInstructionsParams,
    model: LanguageModel,
  ): Promise<string | SystemModelMessage | SystemModelMessage[]> {
    const { context, memory } = params;
    const sections: string[] = [];

    // 全局插值变量。
    const variables: Record<string, string> = {
      WORKSPACE: context.workspace || "/workspace",
      CURRENT_DATE: new Date().toISOString().split("T")[0],
    };

    sections.push(params.instructions);

    if (params.toolKeys.length > 0) {
      const toolInstructions = await toolRegistry.buildInstructions(params.toolKeys, params.deps);
      if (toolInstructions.trim()) {
        sections.push(
          renderTemplate(TOOL_INSTRUCTIONS_PARTIAL, {
            ...variables,
            TOOL_LIST: toolInstructions,
          }),
        );
      }
    }

    // 场景过程 [2.5] —— app 组合的、本次 scoped pass 专属的指令(如 match 工作流)。
    // 与工具段一样 task-stable(scenario spawn 时定死),排在工具段后、memory 前,吃 cache prefix;
    // 普通 run 无 scenario ⇒ 跳过。
    const scenarioInstructions = context.scenario?.instructions?.trim();
    if (scenarioInstructions) sections.push(scenarioInstructions);

    // 仅在 memory 工具启用时注入索引 —— 否则 agent 看得到记忆标题却无法 memory_recall 取全文,
    // 白占 prompt token 且能力不完整。gate 与工具指令段 [2] 一致,都以 toolKeys 为准。
    if (memory?.trim() && params.toolKeys.includes(TOOL_NAME_MEMORY)) {
      sections.push(
        renderTemplate(MEMORY_PARTIAL, {
          ...variables,
          MEMORY_CONTENT: memory.trim(),
        }),
      );
    }

    sections.push(buildEnvironmentSection(context));

    // 两轮渲染的分工:
    //   - 上面每个 partial 的 renderTemplate(...) 处理本段的 section-local
    //     变量(TOOL_LIST / MEMORY_CONTENT)
    //   - 这里再跑一轮,处理没走 partial 的段(constitution / env)
    //     里残留的全局 {{WORKSPACE}} / {{CURRENT_DATE}}
    const template = sections.join("\n\n---\n\n");
    const rendered = renderTemplate(template, variables);

    return createCachedInstructions(rendered, model);
  },
};
