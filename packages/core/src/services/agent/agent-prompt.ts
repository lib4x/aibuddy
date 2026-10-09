import type { AgentPrompt } from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import type { AgentPromptRepository } from "../../repositories/agent-prompt-repository";
import type { AgentService } from "./agent-service";

const log = getLogger("agent-prompt-service");

/**
 * Prompt versions of an expert. Every method is gated like editing the expert itself: the caller must own it or
 * be an admin (`AgentService.assertManageable`). Reads are gated too — versions are an authoring surface, and a
 * draft may hold unreleased instructions. `agentIdOrSlug` is resolved to the expert's id before any repo call.
 */
export interface AgentPromptService {
  list(userId: string, isAdmin: boolean, agentIdOrSlug: string): Promise<AgentPrompt[]>;
  /** Fetch a prompt version; throws NOT_FOUND on miss. */
  get(userId: string, isAdmin: boolean, agentIdOrSlug: string, promptId: string): Promise<AgentPrompt>;
  create(
    userId: string,
    isAdmin: boolean,
    agentIdOrSlug: string,
    data: {
      content: string;
      contentZh?: string;
      note?: string;
      modelId?: string | null;
      tools?: string[] | null;
      publish?: boolean;
      activate?: boolean;
    },
  ): Promise<AgentPrompt>;
  update(
    userId: string,
    isAdmin: boolean,
    agentIdOrSlug: string,
    promptId: string,
    data: { content?: string; contentZh?: string | null; score?: number | null; note?: string | null },
  ): Promise<AgentPrompt>;
  publish(
    userId: string,
    isAdmin: boolean,
    agentIdOrSlug: string,
    promptId: string,
    activate?: boolean,
  ): Promise<AgentPrompt>;
  activate(userId: string, isAdmin: boolean, agentIdOrSlug: string, promptId: string): Promise<AgentPrompt>;
  remove(userId: string, isAdmin: boolean, agentIdOrSlug: string, promptId: string): Promise<void>;
}

export function createAgentPromptService(
  repo: AgentPromptRepository,
  agents: Pick<AgentService, "assertManageable">,
): AgentPromptService {
  async function requireAgentId(userId: string, isAdmin: boolean, agentIdOrSlug: string): Promise<string> {
    return (await agents.assertManageable(userId, isAdmin, agentIdOrSlug)).id;
  }

  async function getPrompt(agentId: string, promptId: string): Promise<AgentPrompt> {
    const row = await repo.get(agentId, promptId);
    if (!row) throw AppError.notFound("Prompt version not found");
    return row;
  }

  return {
    async list(userId, isAdmin, agentIdOrSlug): Promise<AgentPrompt[]> {
      return repo.list(await requireAgentId(userId, isAdmin, agentIdOrSlug));
    },

    async get(userId, isAdmin, agentIdOrSlug, promptId): Promise<AgentPrompt> {
      return getPrompt(await requireAgentId(userId, isAdmin, agentIdOrSlug), promptId);
    },

    async create(userId, isAdmin, agentIdOrSlug, data): Promise<AgentPrompt> {
      if (data.activate && !data.publish) {
        throw AppError.validation("Cannot activate a draft prompt — set publish to true");
      }
      const agentId = await requireAgentId(userId, isAdmin, agentIdOrSlug);

      const version = await repo.nextVersion(agentId);
      const status = data.publish ? "published" : "draft";

      const row = await repo.create(agentId, userId, {
        content: data.content,
        contentZh: data.contentZh,
        note: data.note,
        modelId: data.modelId,
        tools: data.tools,
        status,
        version,
      });

      if (data.activate) {
        await repo.activateOnAgent(agentId, row.id);
      }

      log.info("agentPrompt.created", { agentId, promptId: row.id, version });
      return row;
    },

    async update(userId, isAdmin, agentIdOrSlug, promptId, data): Promise<AgentPrompt> {
      const current = await getPrompt(await requireAgentId(userId, isAdmin, agentIdOrSlug), promptId);

      if (data.content !== undefined && current.status === "published") {
        throw AppError.validation("Cannot edit content of a published prompt — create a new version instead");
      }

      return repo.update(promptId, data);
    },

    async publish(userId, isAdmin, agentIdOrSlug, promptId, activate): Promise<AgentPrompt> {
      const agentId = await requireAgentId(userId, isAdmin, agentIdOrSlug);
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

    async activate(userId, isAdmin, agentIdOrSlug, promptId): Promise<AgentPrompt> {
      const agentId = await requireAgentId(userId, isAdmin, agentIdOrSlug);
      const current = await getPrompt(agentId, promptId);

      if (current.status !== "published") {
        throw AppError.validation("Only published prompts can be activated");
      }

      await repo.activateOnAgent(agentId, promptId);
      return current;
    },

    async remove(userId, isAdmin, agentIdOrSlug, promptId): Promise<void> {
      const agentId = await requireAgentId(userId, isAdmin, agentIdOrSlug);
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
