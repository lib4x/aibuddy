import { asSchema, tool, type Tool } from "ai";

import type { ToolContext } from "./tool-context";

/**
 * `tool()` 的薄封装 —— 把 runtime context 绑定为 `ToolContext`(工具运行期真正需要的收窄面),于是
 * execute 的 `options.context` 直接是 `ToolContext`,免去散落的 `as` 强转。
 *
 * 注意通道:ai@7 里 execute 的 `options.context` 来自 `toolsContext[toolName]` —— 由 `runAgentLoop`
 * 装配 `ToolLoopAgent` 时按工具名映射到共享 context(见 agent-loop.ts)。它**不是** `runtimeContext`
 * (后者只流到 prepareStep / onStepEnd / onToolExecutionEnd)。这两个同名 `context` 但来源不同,是最
 * 容易混的点:工具要拿沙箱等运行期状态,必须靠 `toolsContext`,`runtimeContext` 到不了 execute。
 */
export function defineTool<INPUT, OUTPUT>(config: Tool<INPUT, OUTPUT, ToolContext>) {
  const jsonSchema = asSchema(config.inputSchema).jsonSchema;
  if (isPromiseLike(jsonSchema)) {
    throw new Error("Tool input schemas must expose JSON Schema synchronously at definition time.");
  }
  if (jsonSchema.type !== "object") {
    throw new Error('Tool input schemas must have top-level "type":"object". Wrap unions inside z.object({...}).');
  }
  return tool<INPUT, OUTPUT, ToolContext>(config);
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return typeof value === "object" && value !== null && "then" in value;
}
