import { tool, zodSchema } from "ai";

import type { ServerToolConfig } from "@zapvol/common";
import { reflectBaseConfig, reflectInputSchema, type ReflectOutput } from "@zapvol/common/tools/reflect.tool";

const REFLECT_TOOL_DESCRIPTION = `Pause to reflect on your current progress, assess whether you are on the right track, and decide on the best next step. The reflection is recorded but not shown to the user — it is a private thinking space.

## When to Use

- Mid-task checkpoint: pause to assess if your approach is working before continuing
- Unexpected findings: discovered something that may change your approach
- Stuck or uncertain: need to think through multiple options before choosing one
- Complex multi-step tasks: reflect between stages to ensure coherence

## When NOT to Use

- Simple, straightforward tasks with a clear path
- At the very start before doing any work — act first, reflect when you have information`;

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
