/**
 * RunCode tool — server config.
 * Executes code in a stateful Jupyter kernel via sandbox.
 */

import { tool, zodSchema } from "ai";

import { DataPartEvent } from "@zapvol/common";
import type { ServerToolConfig } from "@zapvol/common";
import { runCodeBaseConfig, runCodeInputSchema, type RunCodeOutput } from "@zapvol/common/tools/run-code.tool";

import { truncateString } from "../compaction/utils";
import type { ZapvolContext } from "../context";

const RUN_CODE_PROMPT = `### Run Code Tool \`run_code\`

Execute code in a stateful Jupyter kernel. Variables persist between calls.
Supports Python (default) and other Jupyter-supported languages.

- Use for data analysis, calculations, charts, and complex computations
- Results can include text output and rich artifacts (images, HTML, SVG)
- Prefer this over shell execute for multi-step computations`;

const RUN_CODE_DESCRIPTION = `Execute code in a stateful sandbox environment (Jupyter kernel).
Variables and imports persist between calls. Returns stdout, artifacts (images/charts), and exit code.`;

export const runCodeServerConfig: ServerToolConfig<typeof runCodeInputSchema, RunCodeOutput> = {
  ...runCodeBaseConfig,
  requiredCapabilities: ["runCode"],
  prompt: async () => RUN_CODE_PROMPT,

  compact: (_toolName, _input, output, { budget, level }) => {
    const text = output.output as string | undefined;
    if (!text || text.length <= budget) return undefined;
    const compacted =
      level === "summary"
        ? text.slice(0, budget) + `...[truncated ${text.length - budget} chars]`
        : truncateString(text, budget >> 1, budget >> 1);
    return { output: { ...output, output: compacted } };
  },

  createTools: async () => ({
    [runCodeBaseConfig.name]: tool({
      description: RUN_CODE_DESCRIPTION,
      inputSchema: zodSchema(runCodeInputSchema),
      execute: async ({ code, language = "python" }, { experimental_context, toolCallId }): Promise<RunCodeOutput> => {
        const ctx = experimental_context as ZapvolContext | undefined;
        if (!ctx?.sandbox) throw new Error("Sandbox is required for code execution");

        return ctx.sandbox.runCode({
          code,
          language,
          onStdout: (line: string) => {
            ctx.writeTransient(DataPartEvent.TOOL_STREAM, {
              toolCallId,
              chunk: { kind: "run-code", type: "stdout", line },
            });
          },
          onStderr: (line: string) => {
            ctx.writeTransient(DataPartEvent.TOOL_STREAM, {
              toolCallId,
              chunk: { kind: "run-code", type: "stderr", line },
            });
          },
          onArtifact: (artifact: unknown) => {
            ctx.writeTransient(DataPartEvent.TOOL_STREAM, {
              toolCallId,
              chunk: { kind: "run-code", type: "artifact", artifact },
            });
          },
        });
      },
    }),
  }),
};
