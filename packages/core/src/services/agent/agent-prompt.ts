import type { AgentPrompt } from "@aibuddy/common";

import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import type { AgentPromptRepository } from "../../repositories/agent-prompt-repository";

const log = getLogger("agent-prompt-service");

export interface AgentPromptService {
  list(agentId: string): Promise<AgentPrompt[]>;
  /** Fetch a prompt version; throws NOT_FOUND on miss. */
  get(agentId: string, promptId: string): Promise<AgentPrompt>;
  create(
    agentId: string,
    userId: string,
    data: { content: string; contentZh?: string; note?: string; publish?: boolean; activate?: boolean },
  ): Promise<AgentPrompt>;
  update(
    agentId: string,
    promptId: string,
    data: { content?: string; contentZh?: string | null; score?: number | null; note?: string | null },
  ): Promise<AgentPrompt>;
  publish(agentId: string, promptId: string, activate?: boolean): Promise<AgentPrompt>;
  activate(agentId: string, promptId: string): Promise<AgentPrompt>;
  remove(agentId: string, promptId: string): Promise<void>;
}

export function createAgentPromptService(repo: AgentPromptRepository): AgentPromptService {
  async function getPrompt(agentId: string, promptId: string): Promise<AgentPrompt> {
    const row = await repo.get(agentId, promptId);
    if (!row) throw AppError.notFound("Prompt version not found");
    return row;
  }

  return {
    async list(agentId: string): Promise<AgentPrompt[]> {
      return repo.list(agentId);
    },

    get: getPrompt,

    async create(
      agentId: string,
      userId: string,
      data: { content: string; contentZh?: string; note?: string; publish?: boolean; activate?: boolean },
    ): Promise<AgentPrompt> {
      if (data.activate && !data.publish) {
        throw AppError.validation("Cannot activate a draft prompt — set publish to true");
      }

      const version = await repo.nextVersion(agentId);
      const status = data.publish ? "published" : "draft";

      const row = await repo.create(agentId, userId, {
        content: data.content,
        contentZh: data.contentZh,
        note: data.note,
        status,
        version,
      });

      if (data.activate) {
        await repo.activateOnAgent(agentId, row.id);
      }

      log.info("agentPrompt.created", { agentId, promptId: row.id, version });
      return row;
    },

    async update(
      agentId: string,
      promptId: string,
      data: { content?: string; contentZh?: string | null; score?: number | null; note?: string | null },
    ): Promise<AgentPrompt> {
      const current = await getPrompt(agentId, promptId);

      if (data.content !== undefined && current.status === "published") {
        throw AppError.validation("Cannot edit content of a published prompt — create a new version instead");
      }

      return repo.update(promptId, data);
    },

    async publish(agentId: string, promptId: string, activate?: boolean): Promise<AgentPrompt> {
      const current = await getPrompt(agentId, promptId);

      if (current.status === "published") {
        throw AppError.validation("Prompt is already published");
      }

      const row = await repo.publish(promptId);

      if (activate) {
        await repo.activateOnAgent(agentId, promptId);
      }

      log.info("agentPrompt.published", { agentId, promptId });
      return row;
    },

    async activate(agentId: string, promptId: string): Promise<AgentPrompt> {
      const current = await getPrompt(agentId, promptId);

      if (current.status !== "published") {
        throw AppError.validation("Only published prompts can be activated");
      }

      await repo.activateOnAgent(agentId, promptId);
      return current;
    },

    async remove(agentId: string, promptId: string): Promise<void> {
      const activePromptId = await repo.getActivePromptId(agentId);
      if (activePromptId === promptId) {
        throw AppError.validation("Cannot delete the active prompt — activate another version first");
      }

      const deleted = await repo.remove(agentId, promptId);
      if (!deleted) throw AppError.notFound("Prompt version not found");
      log.info("agentPrompt.removed", { agentId, promptId });
    },
  };
}
