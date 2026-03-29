/**
 * Title generation service.
 *
 * Simplified version without Redis PubSub — generates title synchronously
 * and updates DB. Stream notifies client via transient data event.
 *
 * Phase C: Redis PubSub for cross-instance title notification.
 */

import { generateText } from "ai";
import { eq } from "drizzle-orm";

import { createModel } from "@zapvol/agent-core";
import { TITLE_PROMPT } from "@zapvol/agent-core/src/prompts/title-prompt";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { task } from "@/db/schema";

const log = createLogger("title-service");

export function createTitleService(db: Database) {
  return {
    /**
     * Generate a title for a task from the user's first message.
     * Non-blocking — errors are logged but don't propagate.
     */
    async generateTitle(taskId: string, messageText: string): Promise<string | null> {
      try {
        const model = createModel("google/gemini-2.5-flash");

        const { text: title } = await generateText({
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          model: model as any,
          system: TITLE_PROMPT,
          prompt: messageText.slice(0, 2000),
        });

        if (!title?.trim()) {
          log.warn("title.empty", { taskId });
          return null;
        }

        const trimmed = title.trim().slice(0, 200);

        await db.update(task).set({ title: trimmed, updatedAt: new Date() }).where(eq(task.id, taskId));

        log.info("title.generated", { taskId, title: trimmed });
        return trimmed;
      } catch (error) {
        log.error("title.failed", { taskId, error });
        return null;
      }
    },
  };
}

export type TitleService = ReturnType<typeof createTitleService>;
