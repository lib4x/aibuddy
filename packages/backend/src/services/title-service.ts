import { generateText } from "ai";

import { createModel } from "../agent/model";
import { TITLE_INSTRUCTIONS } from "../agent/prompts/title-instructions";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { TaskRepository } from "../repositories/task-repository";

export function createTitleService(repo: TaskRepository, log: Logger = noopLogger) {
  return {
    /**
     * Generate a title for a task from the user's first message.
     * Non-blocking — errors are logged but don't propagate.
     */
    async generateTitle(taskId: string, messageText: string): Promise<string | null> {
      try {
        const model = createModel("google/gemini-2.5-flash");

        const { text: title } = await generateText({
          model: model as Parameters<typeof generateText>[0]["model"],
          system: TITLE_INSTRUCTIONS,
          prompt: messageText.slice(0, 2000),
        });

        if (!title?.trim()) {
          log.warn("title.empty", { taskId });
          return null;
        }

        const trimmed = title.trim().slice(0, 200);

        await repo.updateTitle(taskId, trimmed);

        log.info("title.generated", { taskId, title: trimmed });
        return trimmed;
      } catch (error) {
        log.error("title.failed", { taskId, error });
        return null;
      }
    },
  };
}

export type TitleServiceInstance = ReturnType<typeof createTitleService>;
