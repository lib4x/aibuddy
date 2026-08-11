import { aiGenerateText } from "../agent/ai";
import { TITLE_INSTRUCTIONS } from "../agent/prompts/title-instructions";
import { getLogger } from "../logger";
import type { TaskRepository } from "../repositories/task-repository";

const log = getLogger("title-service");

export interface TitleService {
  /** Generate a title for a task from the user's first message. Non-blocking — returns null on empty/error. */
  generateTitle(taskId: string, messageText: string): Promise<string | null>;
}

export function createTitleService(repo: TaskRepository): TitleService {
  return {
    /**
     * Generate a title for a task from the user's first message.
     * Non-blocking — errors are logged but don't propagate.
     */
    async generateTitle(taskId: string, messageText: string): Promise<string | null> {
      try {
        const { text: title } = await aiGenerateText({
          instructions: TITLE_INSTRUCTIONS,
          prompt: messageText.slice(0, 2000),
          modelId: "google/gemini-2.5-flash",
          functionId: "title",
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
