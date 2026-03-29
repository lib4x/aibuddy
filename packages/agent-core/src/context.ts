import type { UIMessageStreamWriter } from "ai";
import { z } from "zod";

import type { DataPartEventType, DataParts } from "@zapvol/common";

/**
 * ZapvolContext schema — the runtime context for agent execution.
 *
 * Mirrors myna's mynaContextSchema with .transform() for method injection.
 * Lives in agent-core (not common) because it contains behavior (methods).
 *
 * Used by: agent-factory, agent-stream, tools, prompt-registry.
 */
export const zapvolContextSchema = z
  .object({
    /** Task ID */
    taskId: z.string(),

    /** User ID */
    userId: z.string(),

    /**
     * Sandbox instance (Phase B)
     * Tools use this directly — no need to go through sandboxManager.
     */
    sandbox: z.any().optional(),

    /** Current time — set at agent creation */
    time: z.date().default(() => new Date()),

    /** Workspace directory path */
    workspace: z.string().default("/workspace"),

    /**
     * Agent model tier — written by agentFactory on creation.
     * Tool layer and prompt layer read from context uniformly.
     */
    tier: z.enum(["lite", "pro", "ultra"]).default("pro"),

    /** Timezone — used in system prompt and tools */
    timezone: z.string().default("Asia/Shanghai"),

    /** Reminders — injected into messages before each LLM call */
    reminders: z.array(z.string()).default([]),

    /**
     * UI message stream writer — for sending custom data events to client.
     * Set by task-execution-service before agent starts.
     */
    writer: z.custom<UIMessageStreamWriter>().optional(),

    /** Tool usage tracking (Phase B) */
    toolUsage: z.record(z.string(), z.unknown()).default({}),

    /** Extensible metadata */
    metadata: z.record(z.string(), z.unknown()).default({}),
  })
  .transform((data) => ({
    ...data,

    /** Add a reminder that will be injected before each LLM call */
    addReminder(reminder: string) {
      data.reminders.push(reminder);
    },

    /** Clear all reminders */
    clearReminders() {
      data.reminders = [];
    },

    /** Format reminders as XML block for injection into messages */
    getRemindersText(): string {
      return data.reminders.length > 0
        ? `<reminders>\n${data.reminders.map((r: string) => `${r}`).join("\n")}\n</reminders>`
        : "";
    },

    /** Format current time for display */
    getFormattedTime(): string {
      return data.time.toLocaleString("zh-CN", { hour12: false });
    },

    /**
     * Write a custom data event to the client stream.
     * Events are defined in DataPartEvent (common package).
     */
    write<T extends DataPartEventType>(event: T, eventData: DataParts[T], transient: boolean = false) {
      if (!data.writer) return;
      (data.writer as UIMessageStreamWriter).write({
        type: `data-${event}`,
        data: eventData,
        transient,
      } as any);
    },

    /**
     * Write a transient data event (not persisted to message history).
     * Used for progress indicators, agent state updates, etc.
     */
    writeTransient<T extends DataPartEventType>(event: T, eventData: DataParts[T]) {
      if (!data.writer) return;
      (data.writer as UIMessageStreamWriter).write({
        type: `data-${event}`,
        data: eventData,
        transient: true,
      } as any);
    },
  }));

/**
 * ZapvolContext — the inferred type from the schema.
 *
 * Includes all fields + injected methods (addReminder, write, writeTransient, etc.)
 */
export type ZapvolContext = z.infer<typeof zapvolContextSchema>;
