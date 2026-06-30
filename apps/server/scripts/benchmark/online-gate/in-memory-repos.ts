/**
 * In-memory compaction repos for the online outcome gate — zero DB, fully
 * isolated per run. They satisfy the same `@zapvol/backend` interfaces the PG /
 * SQLite repos do, so the agent loop + rolling fold behave identically; only the
 * storage substrate differs (the benchmark owns the message list in memory).
 *
 * The runner appends turns to a shared `messages` array (oldest→newest) and these
 * repos read it by reference. Summaries (the rolling generations) + job rows live
 * in plain arrays/maps. The inline job queue drives `runCompactionJob` synchronously
 * after each turn, so there is no cross-process ordering to coordinate.
 */

import type { CompactionJobRow, FallbackTier, RollingSummary, ZapvolMessage } from "@zapvol/common";
import type {
  CompactionJobRepository,
  CompactionRepository,
  StoredToolCompaction,
  ToolCompactionRepository,
} from "@zapvol/backend";

/** Index of the assistant message with `id` in the live stream, or -1. */
function assistantIndex(messages: readonly ZapvolMessage[], id: string): number {
  return messages.findIndex((m) => m.id === id && m.role === "assistant");
}

export interface InMemoryCompactionStore {
  compactionRepo: CompactionRepository;
  compactionJobRepo: CompactionJobRepository;
  toolCompactionRepo: ToolCompactionRepository;
  /** Generations committed so far (oldest→newest), for assertions / metrics. */
  summaries: RollingSummary[];
}

/**
 * @param taskId         the benchmark task id (single task per run)
 * @param getMessages    live accessor to the runner's message array (oldest→newest)
 */
export function createInMemoryCompactionStore(
  taskId: string,
  getMessages: () => readonly ZapvolMessage[],
): InMemoryCompactionStore {
  const summaries: RollingSummary[] = [];
  let summarySeq = 0;
  const jobs = new Map<string, CompactionJobRow>();
  const toolStore = new Map<string, StoredToolCompaction>();

  const compactionRepo: CompactionRepository = {
    async findLatestSummary() {
      return summaries.length ? summaries[summaries.length - 1] : null;
    },

    async findSummaryAtOrBefore(_taskId, beforeAssistantId) {
      const messages = getMessages();
      const boundary = assistantIndex(messages, beforeAssistantId);
      if (boundary === -1) return null;
      // Latest committed generation whose anchor turn is at or before the boundary.
      for (let i = summaries.length - 1; i >= 0; i--) {
        const anchorIdx = assistantIndex(messages, summaries[i].assistantId);
        if (anchorIdx !== -1 && anchorIdx <= boundary) return summaries[i];
      }
      return null;
    },

    async findSummariesUpTo(_taskId, beforeAssistantId) {
      const messages = getMessages();
      const boundary = assistantIndex(messages, beforeAssistantId);
      if (boundary === -1) return [];
      // Index each summary's anchor turn ONCE, then filter + sort on the cached
      // number (avoids re-scanning messages inside the sort comparator).
      return summaries
        .map((s) => ({ s, i: assistantIndex(messages, s.assistantId) }))
        .filter((x) => x.i !== -1 && x.i <= boundary)
        .sort((a, b) => a.i - b.i)
        .map((x) => x.s);
    },

    async findTurnMessages(_taskId, assistantId) {
      const messages = getMessages();
      const idx = assistantIndex(messages, assistantId);
      if (idx === -1) return null;
      const assistant = messages[idx];
      // Nearest preceding non-meta message (the user/tool prompt for this turn).
      let prev: ZapvolMessage | null = null;
      for (let i = idx - 1; i >= 0; i--) {
        if (messages[i].role !== "meta") {
          prev = messages[i];
          break;
        }
      }
      return prev ? [prev, assistant] : [assistant];
    },

    async findPrevAssistantId(_taskId, assistantId) {
      const messages = getMessages();
      const idx = assistantIndex(messages, assistantId);
      if (idx === -1) return null;
      for (let i = idx - 1; i >= 0; i--) {
        if (messages[i].role === "assistant") return messages[i].id;
      }
      return null;
    },

    async commitSummary(_taskId, params) {
      const summary: RollingSummary = {
        id: ++summarySeq,
        taskId,
        assistantId: params.summary.assistantId,
        payload: params.summary.payload,
        fallbackTier: params.summary.fallbackTier,
        inputTokens: params.summary.inputTokens ?? null,
        outputTokens: params.summary.outputTokens ?? null,
        cachedInputTokens: params.summary.cachedInputTokens ?? null,
        modelId: params.summary.modelId ?? null,
        createdAt: new Date(),
      };
      summaries.push(summary);
      // Mark the job ready inline (mirrors the PG/SQLite transactional commit).
      const job = jobs.get(params.jobRow.assistantId);
      if (job) {
        job.status = "ready";
        job.completedAt = new Date();
        job.fallbackTier = params.summary.fallbackTier;
        job.error = null;
      }
      return { summary };
    },
  };

  const compactionJobRepo: CompactionJobRepository = {
    async upsertJob(_taskId, assistantId) {
      const existing = jobs.get(assistantId);
      if (existing) return existing;
      const row: CompactionJobRow = {
        taskId,
        assistantId,
        status: "pending",
        fallbackTier: null,
        enqueuedAt: new Date(),
        processingAt: null,
        completedAt: null,
        attemptCount: 0,
        error: null,
      };
      jobs.set(assistantId, row);
      return row;
    },

    async findJobByAssistantId(_taskId, assistantId) {
      return jobs.get(assistantId) ?? null;
    },

    async markPending(row) {
      const job = jobs.get(row.assistantId);
      if (job) job.status = "pending";
    },

    async markProcessing(row) {
      const job = jobs.get(row.assistantId);
      if (!job || (job.status !== "pending" && job.status !== "failed")) return false;
      job.status = "processing";
      job.processingAt = new Date();
      job.attemptCount += 1;
      return true;
    },

    async markReady(row, fallbackTier: FallbackTier) {
      const job = jobs.get(row.assistantId);
      if (job) {
        job.status = "ready";
        job.completedAt = new Date();
        job.fallbackTier = fallbackTier;
      }
    },

    async markFailed(row, error) {
      const job = jobs.get(row.assistantId);
      if (job) {
        job.status = "failed";
        job.error = error.message;
        job.attemptCount += 1;
      }
    },
  };

  const toolCompactionRepo: ToolCompactionRepository = {
    async put(_taskId, entry) {
      toolStore.set(entry.toolCallId, entry);
    },
    async find(_taskId, toolCallId) {
      return toolStore.get(toolCallId) ?? null;
    },
  };

  return { compactionRepo, compactionJobRepo, toolCompactionRepo, summaries };
}
