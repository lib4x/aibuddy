import { createHash } from "node:crypto";

import { TOOL_NAME_COMPLETE } from "@aibuddy/common";
import type {
  TaskEvaluationEvidence,
  TaskEvaluationSnapshot,
  TaskEvidenceCriterion,
  TaskEvidenceReview,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";

import type {
  EvaluationSourceData,
  TaskEvaluationEvidenceRepository,
} from "@/repositories/task-evaluation-evidence-repository";

export interface TaskEvaluationEvidenceService {
  getSnapshot(taskId: string): Promise<TaskEvaluationSnapshot>;
  getReviewSnapshot(taskId: string): Promise<TaskEvaluationSnapshot>;
}

export function createTaskEvaluationEvidenceService(
  repo: TaskEvaluationEvidenceRepository,
): TaskEvaluationEvidenceService {
  async function getSnapshot(taskId: string): Promise<TaskEvaluationSnapshot> {
    const sources = await repo.findSources(taskId);
    if (!sources) throw AppError.notFound("Task not found");
    return buildEvaluationSnapshot(sources);
  }
  return {
    getSnapshot,
    async getReviewSnapshot(taskId) {
      const snapshot = await getSnapshot(taskId);
      if (snapshot.isActive) throw AppError.validation("Evaluate only an inactive task");
      return snapshot;
    },
  };
}

/** Includes original and recent requests; clipping is explicit and content-addressed. */
export function buildEvaluationSnapshot(source: EvaluationSourceData): TaskEvaluationSnapshot {
  const items: TaskEvaluationEvidence[] = [];
  let remaining = 120_000;
  let omitted = source.omitted;
  function add(
    id: string,
    kind: TaskEvaluationEvidence["kind"],
    text: string,
    messageId: string | null = null,
    stepIndex: number | null = null,
  ) {
    if (!text) return;
    if (remaining <= 0 || items.length >= 500) {
      omitted = true;
      return;
    }
    const excerpt = text.slice(0, Math.min(8000, remaining));
    remaining -= excerpt.length;
    items.push({ id, kind, text: excerpt, messageId, stepIndex, truncated: excerpt.length < text.length });
  }
  // Prioritize all retained user requirements before replies/tool output consume the budget.
  for (const m of source.messages) {
    if (m.role !== "user") continue;
    const parts = Array.isArray(m.parts) ? m.parts : [];
    const text = parts
      .filter((p) => p?.type === "text" && typeof p.text === "string")
      .map((p) => p.text)
      .join("\n");
    add(`message:${m.id}`, "requirement", text, m.id);
  }
  for (const f of source.failures)
    add(`step:${f.id}`, "failure", f.finishReason ?? "unknown", f.messageId, f.stepIndex);
  if (source.task.lastFinishReason && ["failed", "aborted", "interrupted"].includes(source.task.lastFinishReason))
    add(`task:${source.task.id}:finish`, "failure", source.task.lastFinishReason);
  for (const d of source.deliveries)
    add(`delivery:${d.id}`, "delivery", JSON.stringify({ summary: d.summary, paths: d.paths }));
  for (const a of source.artifacts) add(`artifact:${a.id}`, "artifact", JSON.stringify(a));
  for (const m of [...source.messages].reverse()) {
    if (m.role !== "assistant") continue;
    const parts = Array.isArray(m.parts) ? m.parts : [];
    const text = parts
      .filter((p) => p?.type === "text" && typeof p.text === "string")
      .map((p) => p.text)
      .join("\n");
    add(`message:${m.id}`, "reply", text, m.id);
    if (m.feedback === "down") add(`feedback:${m.id}`, "failure", "negative user feedback", m.id);
    parts.forEach((p, index) => {
      if (!p || typeof p !== "object") return;
      const id = `tool:${m.id}:${index}`;
      if (p.state === "output-error" || typeof p.errorText === "string")
        add(id, "failure", JSON.stringify({ tool: p.toolName ?? p.type, error: p.errorText }), m.id);
      else if (
        (String(p.type).startsWith("tool-") || p.type === "dynamic-tool") &&
        p.state === "output-available" &&
        p.output !== undefined
      ) {
        const tool = p.toolName ?? String(p.type).replace(/^tool-/, "");
        const failed =
          p.output &&
          typeof p.output === "object" &&
          (p.output.success === false || typeof p.output.blocked === "string");
        const kind = failed ? "failure" : tool === TOOL_NAME_COMPLETE ? "delivery" : "tool-result";
        add(id, kind, JSON.stringify({ tool, output: p.output }), m.id);
      }
    });
  }
  // Hash the bounded raw source data too, so edits beyond an excerpt invalidate the review.
  const snapshotId = createHash("sha256").update(JSON.stringify(source)).digest("hex");
  return { taskId: source.task.id, snapshotId, capturedAt: Date.now(), isActive: source.task.isActive, items, omitted };
}

/** Reject invented references and unsupported pass claims before storing a review. */
export function validateEvidenceReview(
  snapshot: TaskEvaluationSnapshot,
  criteria: TaskEvidenceCriterion[],
): TaskEvidenceReview {
  const byId = new Map(snapshot.items.map((item) => [item.id, item]));
  const seen = new Set<string>();
  for (const c of criteria) {
    if (seen.has(c.id)) throw AppError.validation("Duplicate criterion ID");
    seen.add(c.id);
    const requirement = byId.get(c.requirementId);
    if (
      requirement?.kind !== "requirement" ||
      !c.requirementQuote.trim() ||
      !requirement.text.includes(c.requirementQuote)
    )
      throw AppError.validation("Criterion must quote a recorded user requirement");
    if (
      c.evidenceIds.some(
        (id) => !byId.has(id) || !["reply", "tool-result", "delivery", "artifact"].includes(byId.get(id)!.kind),
      )
    )
      throw AppError.validation("Invalid delivery evidence reference");
    if (c.failureIds.some((id) => byId.get(id)?.kind !== "failure"))
      throw AppError.validation("Invalid failure reference");
    if (c.status === "unmet" && c.evidenceIds.length === 0 && c.failureIds.length === 0) c.status = "unknown";
    // All conclusions remain model assessments; no metadata-only or assistant-claim pass.
    if (
      c.status === "met" &&
      !c.evidenceIds.some((id) => byId.get(id)?.kind === "tool-result" && !byId.get(id)?.truncated)
    ) {
      c.status = "unknown";
      if (!c.nextAction.trim()) c.nextAction = c.verification;
    }
    if (c.status !== "met" && (!c.nextAction.trim() || !c.verification.trim()))
      throw AppError.validation("Unresolved criteria require a repair action and verification");
  }
  return { snapshot, criteria };
}
