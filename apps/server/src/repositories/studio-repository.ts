import { and, eq } from "drizzle-orm";

import type { StudioCase, StudioRun, StudioSpec, StudioVersion } from "@aibuddy/common";

import type { Database } from "@/db";
import { agent, agentStudio, studioPreview } from "@/db/schemas";

export interface StudioRecord {
  agentId: string;
  revision: number;
  draft: StudioSpec;
  cases: StudioCase[];
  runs: StudioRun[];
  versions: StudioVersion[];
}
export interface StudioRepository {
  get(agentId: string): Promise<StudioRecord | null>;
  initialize(agentId: string, draft: StudioSpec): Promise<void>;
  save(record: StudioRecord, publish?: StudioSpec): Promise<boolean>;
  addPreview(conversationId: string, agentId: string, spec: StudioSpec): Promise<void>;
}
export function createStudioRepository(db: Database): StudioRepository {
  return {
    async get(agentId) {
      const [row] = await db.select().from(agentStudio).where(eq(agentStudio.agentId, agentId));
      return row ?? null;
    },
    async initialize(agentId, draft) {
      await db.insert(agentStudio).values({ agentId, draft }).onConflictDoNothing();
    },
    async save(record, publish) {
      return db.transaction(async (tx) => {
        const { agentId, revision, ...values } = record;
        const rows = await tx
          .update(agentStudio)
          .set({ ...values, revision: revision + 1, updatedAt: new Date() })
          .where(and(eq(agentStudio.agentId, agentId), eq(agentStudio.revision, revision)))
          .returning({ id: agentStudio.agentId });
        if (!rows.length) return false;
        if (publish) {
          const { slug, ...definition } = publish;
          void slug;
          await tx
            .update(agent)
            .set({ ...definition, isActive: true, activePromptId: null, updatedAt: new Date() })
            .where(eq(agent.id, agentId));
        }
        return true;
      });
    },
    async addPreview(conversationId, agentId, spec) {
      await db.insert(studioPreview).values({ conversationId, agentId, spec });
    },
  };
}
