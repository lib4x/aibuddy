import { zodSchema } from "ai";

import { reflectBaseConfig, reflectInputSchema, type ReflectOutput } from "@aibuddy/common/tools/reflect.tool";
import { defineTool, dropCompaction } from "@aibuddy/tool";
import type { ServerToolConfig } from "@aibuddy/tool";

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
  instructions: async () => "",
  createTools: async () => ({
    [reflectBaseConfig.name]: defineTool({
      description: REFLECT_TOOL_DESCRIPTION,
      inputSchema: zodSchema(reflectInputSchema),
      execute: async ({ thoughts }): Promise<ReflectOutput> => {
        if (!thoughts?.trim()) {
          throw new Error("Reflection content cannot be empty");
        }
        return { acknowledged: true };
      },
    }),
  }),

  /**
   * Reflection is transient scaffolding: it steers the next few steps, then carries little
   * forward value. On compaction, `drop` it outright — the drop landing purges the part to an
   * empty shell (input + output elided, no offload, no `view_tool_call`). The raw reflection
   * stays in the immutable `task_message` (admin / replay see it), but the model never reaches
   * back for a used-up reflection, and its content never feeds the rolling summary. reflect is
   * currently the only `drop` declarer. Only large-enough reflections reach precompaction; small
   * ones ride into the FLOOR summary with everything else (see TOOL_PRECOMPACT_THRESHOLD).
   */
  compact: () => dropCompaction,
};
