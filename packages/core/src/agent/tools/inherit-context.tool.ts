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
reuse the previous round's conclusions and do NOT throw them all away. Call \`inherit_context\`
first and give each prior conclusion a verdict:
  - carry:  still true AND applies to the new question → the next round inherits it
  - retain: still true but does NOT apply here → set aside, not inherited (but still remembered)
  - drop:   the drift invalidated it (no longer true) → gone
Persistence follows durability, not transfer: a \`retain\`ed client/generic truth is still saved
to memory — don't \`drop\` something just because it's off-topic now. Only after this judgment do
you plan the new round, then open a \`gate\` for whether to continue here, fork, or merge.`;

const INHERIT_DESCRIPTION = `Judge how each conclusion from the previous round fares under the question's drift.

## When to Use

- The user's follow-up changes the question rather than refining it
- A new round would otherwise silently inherit assumptions that no longer apply
- Before re-planning after any material change of subject

## Verdict — judge EVERY prior conclusion that bears on the new question (an omitted conclusion is one you silently kept)

- \`carry\`: still true AND applies to the new question → the new round inherits it
- \`retain\`: still true but does NOT apply to the new question → not inherited, but kept
- \`drop\`: the drift invalidated it, it is no longer true → neither inherited nor kept

## Scope & memory (orthogonal to the verdict)

- \`scope\` says how far the conclusion travels: \`own\` (this task only) / \`client\` / \`generic\`
- Persistence follows DURABILITY, not transfer: any \`carry\` or \`retain\` with \`scope\` ≠ \`own\` is written to memory (client → project, generic → reference). A durable client truth that doesn't apply to this pivot is \`retain\`, and still saved — don't \`drop\` it for being off-topic
- A \`drop\` with \`scope\` ≠ \`own\` supersedes (removes) any prior memory of that conclusion

## Rules

- \`why\` carries the judgment ("the new segment buys direct, so the channel-partner finding no longer applies"), never a restatement of the conclusion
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
        const carried = conclusions.filter((c) => c.verdict === "carry").length;
        const retained = conclusions.filter((c) => c.verdict === "retain").length;
        const dropped = conclusions.filter((c) => c.verdict === "drop").length;

        // 沉淀跟的是**持久性**，不是「是否迁移到新问题」——凡是「仍为真」(carry|retain)
        // 且「走得出本任务」(scope !== own) 的结论都写盘；一条 `drop`(被漂移证伪) 且非 own
        // 的结论则**取代**旧记忆（删掉同名文件），让错误的旧结论不再残留。memoryService 是
        // 可选依赖（隔离执行路径下可能没有）——没有就只出单不写盘，降级而非报错。
        let persisted = 0;
        let superseded = 0;
        const svc = deps.memoryService;
        if (svc) {
          for (const c of conclusions) {
            if (c.scope === "own") continue;
            const filename = memoryFilename(c);
            if (c.verdict === "drop") {
              // Supersede: an invalidated conclusion should correct/remove any prior memory of it,
              // not linger as a stale truth. Best-effort; only counts when something was there.
              if (await svc.readMemory(filename)) {
                await svc.deleteMemory(filename);
                superseded++;
              }
              continue;
            }
            // carry | retain → still true & durable → persist (upsert)
            await svc.saveMemory({
              filename,
              name: c.text.slice(0, 80),
              description: c.text,
              type: SCOPE_TO_MEMORY_TYPE[c.scope as "client" | "generic"],
              source: "manual",
              content: `${c.text}\n\n_${c.why}_\n\n> 继承自问题漂移：${drift}`,
            });
            persisted++;
          }
        }

        const supersededNote = superseded > 0 ? `, ${superseded} superseded` : "";
        return {
          carried,
          retained,
          dropped,
          persisted,
          superseded,
          message: `${carried} carried, ${retained} retained, ${dropped} dropped, ${persisted} saved${supersededNote}.`,
        };
      },
    }),
  }),

  // 模型侧只需要计数——单子本身（每条结论的 text/why）已经在 input 里，
  // 压缩后重读 input 即可，output 不必重复承载。客户端拿到的是原始 output。
  compact: ({ output }) => compacted({ output: { message: (output as InheritContextOutput).message } }),
};
