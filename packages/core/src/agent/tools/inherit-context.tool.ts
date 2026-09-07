import { zodSchema } from "ai";

import {
  inheritContextBaseConfig,
  inheritContextInputSchema,
  SCOPE_TO_MEMORY_TYPE,
  type InheritContextOutput,
  type InheritedConclusion,
} from "@aibuddy/common/tools/inherit-context.tool";
import type { MemoryService } from "@aibuddy/memory";
import { compacted, defineTool } from "@aibuddy/tool";
import type { ServerToolConfig } from "@aibuddy/tool";

const INHERIT_INSTRUCTIONS = `### Question drift: \`inherit_context\`

When the user's question moves off the one the channel has been answering, do NOT silently
reuse the previous round's conclusions and do NOT throw them all away. Call
\`inherit_context\` first: judge each prior conclusion — does it still hold, and how far does
it travel — then open a \`gate\` for whether to continue here, fork a new channel, or merge
back. Only after that decision do you plan the new round.`;

const INHERIT_DESCRIPTION = `Record which conclusions from the previous round survive the question's drift, and why.

## When to Use

- The user's follow-up changes the question rather than refining it
- A new round would otherwise silently inherit assumptions that no longer hold
- Before re-planning after any material change of subject

## Rules

- Judge EVERY prior conclusion that bears on the new question — a conclusion you omit is a conclusion you silently kept
- \`why\` carries the judgment ("the new segment buys direct, so the channel-partner finding does not transfer"), never a restatement of the conclusion
- \`scope\` decides persistence: \`client\` and \`generic\` conclusions that still hold are written to memory; \`own\` stays in this channel
- Follow with a \`gate\` for continue / fork / merge — this tool records the inheritance, it does not decide the route`;

/** `text` → 稳定的 memory 文件名。同一条结论再次沉淀时命中同名文件，更新而非堆叠。 */
function memoryFilename(c: InheritedConclusion): string {
  const slug =
    c.text
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .split("-")
      .slice(0, 6)
      .join("-") || "conclusion";
  return `${c.scope === "client" ? "client" : "pattern"}-${slug}.md`;
}

export const inheritContextServerConfig: ServerToolConfig<
  typeof inheritContextInputSchema,
  InheritContextOutput,
  { memoryService?: MemoryService }
> = {
  ...inheritContextBaseConfig,
  instructions: async () => INHERIT_INSTRUCTIONS,
  createTools: async (deps) => ({
    [inheritContextBaseConfig.name]: defineTool({
      description: INHERIT_DESCRIPTION,
      inputSchema: zodSchema(inheritContextInputSchema),
      execute: async ({ drift, conclusions }): Promise<InheritContextOutput> => {
        const carried = conclusions.filter((c) => c.carries);
        const dropped = conclusions.length - carried.length;

        // 沉淀只发生在「仍然成立」且「走得出本频道」的结论上。memoryService 是可选依赖
        // （隔离执行路径下可能没有）——没有就只出单，不写盘，行为降级而非报错。
        const persistable = deps.memoryService ? carried.filter((c) => c.scope !== "own") : [];
        for (const c of persistable) {
          await deps.memoryService?.saveMemory({
            filename: memoryFilename(c),
            name: c.text.slice(0, 80),
            description: c.text,
            type: SCOPE_TO_MEMORY_TYPE[c.scope as "client" | "generic"],
            source: "manual",
            content: `${c.text}\n\n_${c.why}_\n\n> 继承自问题漂移：${drift}`,
          });
        }

        return {
          carried: carried.length,
          dropped,
          persisted: persistable.length,
          message: `${carried.length} carried, ${dropped} invalidated, ${persistable.length} saved to memory.`,
        };
      },
    }),
  }),

  // 模型侧只需要计数——单子本身（每条结论的 text/why）已经在 input 里，
  // 压缩后重读 input 即可，output 不必重复承载。客户端拿到的是原始 output。
  compact: ({ output }) => compacted({ output: { message: (output as InheritContextOutput).message } }),
};
