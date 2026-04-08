import { tool, zodSchema } from "ai";

import type { ServerToolConfig } from "@zapvol/common";
import { reflectBaseConfig, reflectInputSchema, type ReflectOutput } from "@zapvol/common/tools/reflect.tool";

const REFLECT_TOOL_DESCRIPTION = `Reflect on your current progress and thinking.

## When to Use

- Mid-task checkpoint: pause to assess if on right track
- Unexpected findings: discovered something that changes approach
- Stuck or uncertain: need to think through options
- Complex multi-step tasks: regularly reflect between stages

## When NOT to Use

- Simple, straightforward tasks with clear path
- At the very start before doing any work

## Key Principles

- Be specific about findings and their implications
- Identify gaps in understanding or approach
- Question assumptions if something seems off
- Propose concrete next steps based on reflection`;

export const reflectServerConfig: ServerToolConfig<typeof reflectInputSchema, ReflectOutput> = {
  ...reflectBaseConfig,
  prompt: async () => "",
  createTools: async () => ({
    [reflectBaseConfig.name]: tool({
      description: REFLECT_TOOL_DESCRIPTION,
      inputSchema: zodSchema(reflectInputSchema),
      execute: async ({ thoughts }): Promise<ReflectOutput> => {
        if (!thoughts?.trim()) {
          throw new Error("Reflection content cannot be empty");
        }
        return { type: "reflection", content: thoughts };
      },
    }),
  }),
};
