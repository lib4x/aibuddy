import type { LanguageModel, SystemModelMessage } from "ai";

import { TOOL_NAME_MEMORY } from "@zapvol/common";

import type { RuntimeContext } from "./context";
import { MEMORY_PARTIAL } from "./memory";
import { createCachedInstructions } from "./model";
import { MAIN_INSTRUCTIONS } from "./prompts/main-instructions";
import { renderTemplate, TOOL_INSTRUCTIONS_PARTIAL } from "./prompts/partials";
import { TASK_INSTRUCTIONS } from "./prompts/task-instructions";
import { TEAM_INSTRUCTIONS } from "./prompts/team-instructions";
import { toolRegistry } from "./tools";
import type { ToolBuildDeps } from "./tools/types";
import type { AgentKind } from "./types";

/**
 * Core 系统提示按 agent 类型选择。三种 kind 对应不同 ReAct 节奏:
 *   main         — 主 agent,完整 HITL 流程(澄清 + 确认 + 交付)
 *   subagent  — task 工具调起的子 agent,无澄清/确认,仅靠 `complete` 交付
 *   team      — 团队成员,通过 team_mailbox 协作,无 HITL 直接交付
 */
const CORE_INSTRUCTIONS_BY_KIND: Record<AgentKind, string> = {
  main: MAIN_INSTRUCTIONS,
  subagent: TASK_INSTRUCTIONS,
  team: TEAM_INSTRUCTIONS,
} as const;

/**
 * Environment 段 —— 每次调用 date / sandbox.summary 都可能变,是 system prompt
 * 里最不稳定的部分。build() 中固定排在最后 [4],否则会把前面所有稳定段的
 * cache prefix 拉脏,Anthropic prompt cache 全部失效。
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
  /** 用户 memory 内容(从 Memory service 读)。可选 —— 例如 subagent 不注入 memory。 */
  memory?: string;
  /**
   * 调用方拼好的额外 instructions 段,注入位置在 [1] core 之后、[2] tools 之前。
   * 实际承载内容因调用路径而异:
   *   - chat-execution / task-orchestrator → routing anchors + quality anchors
   *     (+ 可选 conversation charter + DB `agents.instructions`)
   *   - task tool / team-execution         → subagent / member definition 的
   *     `instructions` 字段
   * 这一层应该是 task 生命周期内稳定的(跟 core 一起进 cache prefix),不要往里塞
   * 跨 turn 变化的内容。
   */
  extraInstructions?: string;
  /** 决定 [1] System Core 选用哪个 instructions。见 `CORE_INSTRUCTIONS_BY_KIND`。 */
  kind?: AgentKind;
  /** 构造期注入依赖(转发给各 tool 的 prompt();见 ToolBuildDeps)。 */
  deps: ToolBuildDeps;
}

/**
 * Instructions Builder —— 动态拼装 agent 的系统 instructions(system prompt 那一半;对话消息由
 * compaction 的 buildTurnInput 另行构建)。
 *
 * 拼装顺序(从 cache-稳定 到 cache-易变,等价于 Anthropic prompt cache 的 prefix 顺序):
 *   [1]   System Core         — kind 决定;静态字符串
 *   [1.5] Agent Custom        — DB agents.instructions;按行变,不按 turn 变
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

    // 全局插值变量。任何 section(包括没走 partial 模板的 core / extraInstructions /
    // env)里出现的 {{WORKSPACE}} / {{CURRENT_DATE}} 都会在末尾二轮被替换。
    const variables: Record<string, string> = {
      WORKSPACE: context.workspace || "/workspace",
      CURRENT_DATE: new Date().toISOString().split("T")[0],
    };

    sections.push(CORE_INSTRUCTIONS_BY_KIND[params.kind ?? "main"]);

    if (params.extraInstructions?.trim()) {
      sections.push(`## Agent Instructions\n\n${params.extraInstructions.trim()}`);
    }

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

    // 仅在 memory 工具启用时注入索引 —— 否则 agent 看得到记忆标题却无法 recall_memory 取全文,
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
    //   - 这里再跑一轮,处理没走 partial 的段(core / extraInstructions / env)
    //     里残留的全局 {{WORKSPACE}} / {{CURRENT_DATE}}
    const template = sections.join("\n\n---\n\n");
    const rendered = renderTemplate(template, variables);

    return createCachedInstructions(rendered, model);
  },
};
