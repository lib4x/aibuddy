import type { LanguageModel, SystemModelMessage } from "ai";

import { renderTemplate, TOOL_NAME_MEMORY } from "@aibuddy/common";
import { createCachedInstructions } from "@aibuddy/ai";
import { MEMORY_PARTIAL } from "@aibuddy/memory";
import type { ToolBuildDeps } from "@aibuddy/tool";

import type { RuntimeContext } from "./context";
import { TOOL_INSTRUCTIONS_PARTIAL } from "./prompts/partials";
import { toolRegistry } from "./tools";

/** 段间分隔:同一组内(静态段之间 / 动态段之间)各自用它 join。 */
const SECTION_SEP = "\n\n---\n\n";

/**
 * Environment 段 —— 每次调用 date / sandbox.summary 都可能变,是 system prompt 里最易变的部分。
 * build() 中与 memory 一起归入**动态尾块**(缓存断点之后、不带 cacheControl),故它的抖动不会拉脏
 * 前面 constitution/tools 的缓存前缀。见 instructionsBuilder 顶部的分组说明。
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
 * 按 cache 稳定性分成**两组**,产出「静态前缀块 + 动态尾块」两条 leading system message —— adapter 会把
 * 它们合进**同一个 `system[]` 数组**,只有静态块带 cacheControl(即缓存断点 ①):
 *
 *   [静态前缀 · cached ①]
 *     [1]   Base Instructions — buildAgentInstructions 拼好的完整宪法;task 内、跨 turn 恒定
 *     [2]   Tool Instructions — 由 toolKeys 决定;task 内恒定
 *     [2.5] Scenario          — scenario spawn 时定死;task 内恒定
 *   [动态尾块 · uncached]
 *     [3]   Memory            — 用户 memory 索引(per-user);turn 粒度会变(save / recall 重排),但体积小
 *     [4]   Environment       — date / timezone / sandbox 摘要;每次调用都可能变
 *
 * 为何这样切:动态尾块小、全价重算几乎不花钱;一旦把它并进缓存前缀,memory / env 任一抖动就会把
 * constitution+tools 这个 token 大头前缀整个作废重写。断点落在静态块尾、动态内容在其后 = prompt-caching
 * 的 "shared prefix, varying suffix"。**改动分组前先想 cache 命中率。**
 *
 * 返回 string(非 Anthropic:两组合成一条,无缓存)或 SystemModelMessage[](Anthropic:静态块带
 * cache_control marker + 动态尾块裸块)。
 */
export const instructionsBuilder = {
  async build(
    params: BuildInstructionsParams,
    model: LanguageModel,
  ): Promise<string | SystemModelMessage | SystemModelMessage[]> {
    const { context, memory } = params;

    // 全局插值变量。
    const variables: Record<string, string> = {
      WORKSPACE: context.workspace || "/workspace",
      CURRENT_DATE: new Date().toISOString().split("T")[0],
    };

    // ── 静态前缀 [1][2][2.5] —— 跨 turn 恒定、token 大头,吃缓存 ①。
    const staticSections: string[] = [params.instructions];

    if (params.toolKeys.length > 0) {
      const toolInstructions = await toolRegistry.buildInstructions(params.toolKeys, params.deps);
      if (toolInstructions.trim()) {
        staticSections.push(renderTemplate(TOOL_INSTRUCTIONS_PARTIAL, { ...variables, TOOL_LIST: toolInstructions }));
      }
    }

    // 场景过程 [2.5] —— app 组合的、本次 scoped pass 专属的指令(如 match 工作流)。
    // 与工具段一样 task-stable(scenario spawn 时定死),留在静态前缀里吃 cache;普通 run 无 scenario ⇒ 跳过。
    const scenarioInstructions = context.scenario?.instructions?.trim();
    if (scenarioInstructions) staticSections.push(scenarioInstructions);

    // ── 动态尾块 [3][4] —— turn 粒度会变、体积小,断点之后、全价重算,故不脏化上面的大前缀。
    const dynamicSections: string[] = [];

    // 仅在 memory 工具启用时注入索引 —— 否则 agent 看得到记忆标题却无法 memory_recall 取全文,
    // 白占 prompt token 且能力不完整。gate 与工具指令段 [2] 一致,都以 toolKeys 为准。
    if (memory?.trim() && params.toolKeys.includes(TOOL_NAME_MEMORY)) {
      dynamicSections.push(renderTemplate(MEMORY_PARTIAL, { ...variables, MEMORY_CONTENT: memory.trim() }));
    }

    dynamicSections.push(buildEnvironmentSection(context));

    // 每组 join 后再跑一轮全局渲染 —— partial 已处理各自 section-local 变量(TOOL_LIST / MEMORY_CONTENT),
    // 这轮补没走 partial 的段(constitution / env)里残留的 {{WORKSPACE}} / {{CURRENT_DATE}}。
    const staticText = renderTemplate(staticSections.join(SECTION_SEP), variables);
    const dynamicText = renderTemplate(dynamicSections.join(SECTION_SEP), variables);

    const staticInstructions = createCachedInstructions(staticText, model);

    // 非 Anthropic:createCachedInstructions 返回裸 string(不打 cacheControl),拆分无收益 ⇒ 合回一条。
    if (typeof staticInstructions === "string") {
      return `${staticInstructions}${SECTION_SEP}${dynamicText}`;
    }

    // Anthropic:静态前缀块(带 cacheControl)+ 动态尾块(裸块),同为 leading system message ——
    // adapter 合进唯一的 `system[]` 数组、逐 block 落 cache_control,故断点只落在静态块尾。
    const staticMessages: SystemModelMessage[] = Array.isArray(staticInstructions)
      ? staticInstructions
      : [staticInstructions];
    const dynamicMessage: SystemModelMessage = { role: "system", content: dynamicText };
    return [...staticMessages, dynamicMessage];
  },
};
