import { and, desc, eq, max } from "drizzle-orm";

import type { AgentPromptRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { agent, agentPrompt } from "@/db/schemas";
import { toAgentPrompt } from "@/mappers/agent-prompt-mapper";

export function createAgentPromptRepository(db: Database): AgentPromptRepository {
  return {
    async list(agentId) {
      const rows = await db.query.agentPrompt.findMany({
        where: eq(agentPrompt.agentId, agentId),
        orderBy: desc(agentPrompt.version),
      });
      return rows.map(toAgentPrompt);
    },

    async get(agentId, promptId) {
      const row = await db.query.agentPrompt.findFirst({
        where: and(eq(agentPrompt.id, promptId), eq(agentPrompt.agentId, agentId)),
      });
      if (!row) return null;
      return toAgentPrompt(row);
    },

    async create(agentId, userId, data) {
      const [row] = await db
        .insert(agentPrompt)
        .values({
          agentId,
          version: data.version,
          content: data.content,
          contentZh: data.contentZh ?? null,
          status: data.status,
          note: data.note ?? null,
          modelId: data.modelId ?? null,
          tools: data.tools ?? null,
          createdBy: userId,
        })
        .returning();
      return toAgentPrompt(row);
    },

    async update(promptId, data) {
      const [row] = await db
        .update(agentPrompt)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(agentPrompt.id, promptId))
        .returning();
      return toAgentPrompt(row);
    },

    async publish(promptId) {
      const [row] = await db
        .update(agentPrompt)
        .set({ status: "published", updatedAt: new Date() })
        .where(eq(agentPrompt.id, promptId))
        .returning();
      return toAgentPrompt(row);
    },

    async activateOnAgent(agentId, promptId) {
      // Sync the activated prompt's content into `agent.instructions` — the
      // column every execution path reads (buildSubagentDefs, chat/router,
      // getAgentMembers). Without this the versioned prompt never reaches the
      // running agent, so edited role prompts have no effect.
      // Scope the lookup to this agent (defence-in-depth over the service's own
      // ownership check) and skip the write if the prompt is gone (a delete
      // racing activation) — blanking `instructions` to null would strip the
      // agent's prompt instead of leaving it intact.
      const prompt = await db.query.agentPrompt.findFirst({
        where: and(eq(agentPrompt.id, promptId), eq(agentPrompt.agentId, agentId)),
      });
      if (!prompt) return;
      await db
        .update(agent)
        .set({
          activePromptId: promptId,
          instructions: prompt.content,
          modelId: prompt.modelId ?? null,
          tools: prompt.tools ?? null,
          updatedAt: new Date(),
        })
        .where(eq(agent.id, agentId));
    },

    async getActivePromptId(agentId) {
      const row = await db.query.agent.findFirst({ where: eq(agent.id, agentId) });
      return row?.activePromptId ?? null;
    },

    async remove(agentId, promptId) {
      const deleted = await db
        .delete(agentPrompt)
        .where(and(eq(agentPrompt.id, promptId), eq(agentPrompt.agentId, agentId)))
        .returning();
      return deleted.length > 0;
    },

    async nextVersion(agentId) {
      const [result] = await db
        .select({ maxVersion: max(agentPrompt.version) })
        .from(agentPrompt)
        .where(eq(agentPrompt.agentId, agentId));
      return (result?.maxVersion ?? 0) + 1;
    },
  };
}
