import { and, desc, eq, max } from "drizzle-orm";

import type { AgentPrompt } from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { agent, agentPrompt } from "@/db/schema";
import { toAgentPrompt } from "@/mappers/agent-prompt-mapper";

const log = createLogger("agent-prompt-service");

export function createAgentPromptService(db: Database) {
  /** Get next version number for an agent */
  async function nextVersion(agentId: string): Promise<number> {
    const [result] = await db
      .select({ maxVersion: max(agentPrompt.version) })
      .from(agentPrompt)
      .where(eq(agentPrompt.agentId, agentId));
    return (result?.maxVersion ?? 0) + 1;
  }

  return {
    /** List all prompt versions for an agent (newest first) */
    async list(agentId: string): Promise<AgentPrompt[]> {
      const rows = await db.query.agentPrompt.findMany({
        where: eq(agentPrompt.agentId, agentId),
        orderBy: desc(agentPrompt.version),
      });
      return rows.map(toAgentPrompt);
    },

    /** Get a single prompt version by ID */
    async get(agentId: string, promptId: string): Promise<AgentPrompt> {
      const row = await db.query.agentPrompt.findFirst({
        where: and(eq(agentPrompt.id, promptId), eq(agentPrompt.agentId, agentId)),
      });
      if (!row) throw AppError.notFound("Prompt version not found");
      return toAgentPrompt(row);
    },

    /** Create a new prompt version */
    async create(
      agentId: string,
      userId: string,
      data: { content: string; contentZh?: string; note?: string; publish?: boolean; activate?: boolean },
    ): Promise<AgentPrompt> {
      if (data.activate && !data.publish) {
        throw AppError.validation("Cannot activate a draft prompt — set publish to true");
      }

      const version = await nextVersion(agentId);
      const status = data.publish ? "published" : "draft";

      const [row] = await db
        .insert(agentPrompt)
        .values({
          agentId,
          version,
          content: data.content,
          contentZh: data.contentZh ?? null,
          status,
          note: data.note ?? null,
          createdBy: userId,
        })
        .returning();

      if (data.activate) {
        await db.update(agent).set({ activePromptId: row.id, updatedAt: new Date() }).where(eq(agent.id, agentId));
      }

      log.info("prompt.created", { agentId, promptId: row.id, version, status });
      return toAgentPrompt(row);
    },

    /** Update a draft prompt's content, score, or note. Only drafts can have content edited. */
    async update(
      agentId: string,
      promptId: string,
      data: { content?: string; contentZh?: string | null; score?: number | null; note?: string | null },
    ): Promise<AgentPrompt> {
      const current = await this.get(agentId, promptId);

      if (data.content !== undefined && current.status === "published") {
        throw AppError.validation("Cannot edit content of a published prompt — create a new version instead");
      }

      const [row] = await db
        .update(agentPrompt)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(agentPrompt.id, promptId))
        .returning();

      log.info("prompt.updated", { agentId, promptId, fields: Object.keys(data) });
      return toAgentPrompt(row);
    },

    /** Publish a draft prompt. Optionally activate it. */
    async publish(agentId: string, promptId: string, activate?: boolean): Promise<AgentPrompt> {
      const current = await this.get(agentId, promptId);

      if (current.status === "published") {
        throw AppError.validation("Prompt is already published");
      }

      const [row] = await db
        .update(agentPrompt)
        .set({ status: "published", updatedAt: new Date() })
        .where(eq(agentPrompt.id, promptId))
        .returning();

      if (activate) {
        await db.update(agent).set({ activePromptId: promptId, updatedAt: new Date() }).where(eq(agent.id, agentId));
      }

      log.info("prompt.published", { agentId, promptId, activated: !!activate });
      return toAgentPrompt(row);
    },

    /** Activate a published prompt version */
    async activate(agentId: string, promptId: string): Promise<AgentPrompt> {
      const current = await this.get(agentId, promptId);

      if (current.status !== "published") {
        throw AppError.validation("Only published prompts can be activated");
      }

      await db.update(agent).set({ activePromptId: promptId, updatedAt: new Date() }).where(eq(agent.id, agentId));

      log.info("prompt.activated", { agentId, promptId, version: current.version });
      return current;
    },

    /** Delete a prompt version. Cannot delete the currently active prompt. */
    async remove(agentId: string, promptId: string): Promise<null> {
      // Check if this prompt is currently active
      const agentRow = await db.query.agent.findFirst({
        where: eq(agent.id, agentId),
      });

      if (agentRow?.activePromptId === promptId) {
        throw AppError.validation("Cannot delete the active prompt — activate another version first");
      }

      const deleted = await db
        .delete(agentPrompt)
        .where(and(eq(agentPrompt.id, promptId), eq(agentPrompt.agentId, agentId)))
        .returning();

      if (deleted.length === 0) throw AppError.notFound("Prompt version not found");

      log.info("prompt.deleted", { agentId, promptId });
      return null;
    },
  };
}

export type AgentPromptService = ReturnType<typeof createAgentPromptService>;
