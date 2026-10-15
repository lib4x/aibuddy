import { createHash, randomUUID } from "node:crypto";

import type { AgentDetail, StudioCase, StudioDocument, StudioPreviewResult, StudioSpec } from "@aibuddy/common";
import { studioSpecSchema } from "@aibuddy/common";
import type { AgentService, ChatService } from "@aibuddy/core";
import { AppError } from "@aibuddy/errors";

import type { StudioRecord, StudioRepository } from "@/repositories/studio-repository";

function specFromAgent(agent: AgentDetail): StudioSpec {
  return studioSpecSchema.parse({
    ...agent,
    persona: agent.persona ?? "",
    description: agent.description ?? "",
    category: agent.category ?? "general",
    instructions: agent.instructions ?? "",
  });
}
function fingerprint(spec: StudioSpec): string {
  return createHash("sha256")
    .update(JSON.stringify(studioSpecSchema.parse(spec)))
    .digest("hex");
}
function hasInstructions(content: string): boolean {
  // A generated outline without any content is not an executable working method.
  return Boolean(content.replace(/^#{1,6}\s+.*$/gm, "").trim());
}
export interface AdminStudioService {
  get(agentId: string): Promise<StudioDocument>;
  save(agentId: string, input: { revision: number; draft: StudioSpec; cases: StudioCase[] }): Promise<StudioDocument>;
  preview(userId: string, agentId: string, input: { revision: number; caseId?: string }): Promise<StudioPreviewResult>;
  review(
    userId: string,
    agentId: string,
    input: { revision: number; conversationId: string; verdict: "pass" | "adjust" },
  ): Promise<StudioDocument>;
  publish(userId: string, agentId: string, input: { revision: number; note: string }): Promise<StudioDocument>;
}
export function createAdminStudioService(
  repo: StudioRepository,
  agents: Pick<AgentService, "get">,
  chats: Pick<ChatService, "create" | "remove" | "getMessages">,
): AdminStudioService {
  async function load(id: string): Promise<{ record: StudioRecord; live: AgentDetail }> {
    const live = await agents.get(id);
    let record = await repo.get(live.id);
    if (!record) {
      await repo.initialize(live.id, specFromAgent(live));
      record = await repo.get(live.id);
    }
    if (!record) throw AppError.notFound("Studio document not found");
    return { record, live };
  }
  function requireRevision(record: StudioRecord, revision: number) {
    if (record.revision !== revision) throw AppError.conflict("The expert was edited elsewhere. Reload before saving.");
  }
  async function persist(record: StudioRecord, publish?: StudioSpec) {
    if (!(await repo.save(record, publish)))
      throw AppError.conflict("The expert was edited elsewhere. Reload before saving.");
  }
  function toDocument(record: StudioRecord, live: AgentDetail): StudioDocument {
    return { ...record, live: specFromAgent(live), isActive: live.isActive, fingerprint: fingerprint(record.draft) };
  }
  async function get(id: string) {
    const { record, live } = await load(id);
    return toDocument(record, live);
  }
  return {
    get,
    async save(id, input) {
      const { record, live } = await load(id);
      requireRevision(record, input.revision);
      if (input.draft.slug !== live.slug) throw AppError.validation("The expert identifier cannot change");
      await persist({ ...record, draft: input.draft, cases: input.cases });
      return get(id);
    },
    async preview(userId, id, input) {
      const { record } = await load(id);
      requireRevision(record, input.revision);
      if (!hasInstructions(record.draft.instructions)) throw AppError.validation("Working instructions are required");
      const test = input.caseId ? record.cases.find((c) => c.id === input.caseId) : undefined;
      if (input.caseId && (!test || !test.input.trim() || !test.expected.trim()))
        throw AppError.validation("A task and expected behavior are required");
      const conversationId = await chats.create(userId, { type: "direct", agentId: record.agentId });
      try {
        await repo.addPreview(conversationId, record.agentId, record.draft);
        if (test) {
          await persist({
            ...record,
            runs: [
              ...record.runs.filter((r) => r.caseId !== test.id),
              {
                caseId: test.id,
                conversationId,
                fingerprint: fingerprint(record.draft),
                caseSignature: JSON.stringify(test),
                createdAt: new Date().toISOString(),
                verdict: null,
              },
            ],
          });
        }
      } catch (error) {
        await chats.remove(userId, conversationId);
        throw error;
      }
      return { conversationId, document: await get(id) };
    },
    async review(userId, id, input) {
      const { record } = await load(id);
      requireRevision(record, input.revision);
      const run = record.runs.find((r) => r.conversationId === input.conversationId);
      const test = record.cases.find((c) => c.id === run?.caseId);
      if (!run || !test || run.fingerprint !== fingerprint(record.draft) || run.caseSignature !== JSON.stringify(test))
        throw AppError.conflict("The configuration or test has changed. Run the test again.");
      const messages = await chats.getMessages(userId, input.conversationId, { limit: 100 });
      const requestIndex = messages.findIndex(
        (m) =>
          m.senderType === "user" &&
          m.parts.some(
            (part) =>
              typeof part === "object" &&
              part !== null &&
              "type" in part &&
              part.type === "text" &&
              "text" in part &&
              part.text === test.input,
          ),
      );
      const last = messages.at(-1);
      if (
        requestIndex < 0 ||
        !last ||
        last.senderType !== "agent" ||
        last.senderId !== record.agentId ||
        last.status !== "completed" ||
        !last.parts.length ||
        messages.indexOf(last) <= requestIndex ||
        messages.some((m) => m.status === "streaming") ||
        messages.length === 100
      )
        throw AppError.validation("Run the case request and wait for a completed expert reply before reviewing");
      await persist({
        ...record,
        runs: record.runs.map((r) =>
          r === run ? { ...r, verdict: input.verdict, reviewedBy: userId, reviewedAt: new Date().toISOString() } : r,
        ),
      });
      return get(id);
    },
    async publish(userId, id, input) {
      const { record, live } = await load(id);
      requireRevision(record, input.revision);
      if (!record.draft.description.trim() || !hasInstructions(record.draft.instructions))
        throw AppError.validation("Define the responsibility and working method before publishing");
      const versions = [...record.versions];
      if (!versions.length && live.isActive)
        versions.push({
          id: randomUUID(),
          number: 1,
          spec: specFromAgent(live),
          note: "",
          createdBy: userId,
          createdAt: new Date().toISOString(),
        });
      versions.push({
        id: randomUUID(),
        number: versions.length + 1,
        spec: record.draft,
        note: input.note,
        createdBy: userId,
        createdAt: new Date().toISOString(),
      });
      await persist({ ...record, versions }, record.draft);
      return get(id);
    },
  };
}
