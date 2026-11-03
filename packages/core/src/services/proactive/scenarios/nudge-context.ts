import type { ProactiveControlSnapshot, ProactiveEvaluationInput, ProactiveEvidence } from "@aibuddy/common";

import type { NudgeContext } from "./nudge-policy";
import { buildNudgeAssessmentScenario } from "./nudge-scenario";

export interface NudgeOwnershipRecord {
  id: string;
  status: "active" | "completed" | "failed" | "cancelled";
}

export interface NudgeAssessmentContextParams {
  occurrenceId: string;
  context: NudgeContext;
  ownership: NudgeOwnershipRecord[];
  capturedAt: number;
  wakeAllowed?: boolean;
  mode?: "observe" | "active";
  controls?: ProactiveControlSnapshot;
}

/** Only the host calls this builder. Message bodies never choose trust, authority or source identities. */
export function buildNudgeAssessmentInput(params: NudgeAssessmentContextParams): ProactiveEvaluationInput {
  const { occurrenceId, context, ownership, capturedAt } = params;
  const conv = context.conversation;
  const wakeAllowed =
    params.mode !== "active" &&
    params.wakeAllowed === true &&
    Boolean(conv.nudgeAgentId && conv.defaultAgentId && conv.createdBy);
  const evidence: ProactiveEvidence[] = [
    {
      id: "host.binding",
      source: `chat_conversation:${conv.id}:binding`,
      scopeId: conv.id,
      fact: `nudgeAgentId=${conv.nudgeAgentId ?? "none"}; defaultAgentId=${conv.defaultAgentId ?? "none"}; ownerId=${conv.createdBy ?? "none"}; wakeMembershipVerified=${wakeAllowed}`,
      kind: "authorization",
      trust: "system",
      observedAt: capturedAt,
      expiresAt: capturedAt + 300_000,
    },
    {
      id: "host.activity",
      source: `trigger_occurrence:${occurrenceId}`,
      scopeId: conv.id,
      fact: `Current conversation=${conv.id}; lastMessageAt=${conv.lastMessageAt ?? "none"}; idle trigger received.`,
      kind: "fact",
      trust: "system",
      observedAt: capturedAt,
      expiresAt: capturedAt + 300_000,
    },
  ];
  for (const message of context.messages.slice(-20)) {
    const body = message.parts
      .flatMap((part) => {
        if (typeof part !== "object" || part === null || !("type" in part) || part.type !== "text") return [];
        return "text" in part && typeof part.text === "string" ? [part.text] : [];
      })
      .join("\n")
      .slice(0, 2000);
    evidence.push({
      id: `message.${message.id}`,
      source: `chat_message:${message.id}`,
      scopeId: conv.id,
      fact: `senderType=${message.senderType}; senderId=${message.senderId ?? "none"}; createdAt=${message.createdAt}\n${body || "[non-text message]"}`,
      kind: "fact",
      trust: "untrusted",
      observedAt: capturedAt,
      expiresAt: capturedAt + 300_000,
    });
  }
  const existingTasks: ProactiveEvaluationInput["existingTasks"] = ownership.slice(0, 32).map((record) => {
    const evidenceId = `wake.${record.id}`;
    evidence.push({
      id: evidenceId,
      source: `chat_wake_action:${record.id}`,
      scopeId: conv.id,
      fact: `Wake action ${record.id} has status=${record.status}; it has no task-input subscription.`,
      kind: "fact",
      trust: "system",
      observedAt: capturedAt,
      expiresAt: capturedAt + 60_000,
    });
    return {
      id: record.id,
      kind: "chat_wake_action" as const,
      scopeId: conv.id,
      status: record.status,
      acceptsInput: false,
      subscribed: false,
      evidenceId,
    };
  });
  const controls = params.controls;
  const activeHolds: ProactiveEvaluationInput["activeHolds"] = [];
  if (controls) {
    evidence.push({
      id: "host.coverage",
      source: controls.review
        ? "proactive_coverage_review:" + controls.review.id
        : "proactive_control_snapshot:" + conv.id,
      scopeId: conv.id,
      kind: "fact",
      trust: "system",
      observedAt: controls.capturedAt,
      expiresAt: Math.min(controls.capturedAt + 60_000, controls.review?.expiresAt ?? Infinity),
      fact:
        "stateKey=" +
        controls.stateKey +
        "; holds=" +
        controls.coverage.holds +
        "; ownership=" +
        controls.coverage.ownership +
        "; reviewedBy=" +
        (controls.review?.reviewedBy ?? "none"),
    });
    existingTasks.length = 0;
    for (const record of controls.ownership.slice(0, 16)) {
      const evidenceId = `owner.${record.kind}.${record.id}`;
      evidence.push({
        id: evidenceId,
        source: record.source,
        scopeId: conv.id,
        fact: `kind=${record.kind}; id=${record.id}; status=${record.status}; acceptsInput=${record.acceptsInput}; subscribed=${record.subscribed}`,
        kind: "fact",
        trust: "system",
        observedAt: controls.capturedAt,
        expiresAt: controls.capturedAt + 60_000,
      });
      existingTasks.push({
        id: record.id,
        kind: record.kind,
        scopeId: conv.id,
        status: record.status,
        acceptsInput: record.acceptsInput,
        subscribed: record.subscribed,
        evidenceId,
      });
    }
    for (const hold of controls.holds.slice(0, 16)) {
      if (hold.releasedAt !== null) continue;
      const evidenceId = `hold.${hold.id}`;
      evidence.push({
        id: evidenceId,
        source: `proactive_hold:${hold.id}`,
        scopeId: conv.id,
        fact: `requirement=${hold.requirement}; issuer=${hold.createdBy}; createdAt=${hold.createdAt}; reason=${hold.reason}`,
        kind: "human_instruction",
        trust: "verified_human",
        observedAt: controls.capturedAt,
        expiresAt: controls.capturedAt + 60_000,
      });
      activeHolds.push({ id: hold.id, scopeId: conv.id, evidenceId, requirement: hold.requirement });
    }
  }
  return {
    version: 1,
    mode: params.mode ?? "observe",
    capturedAt,
    businessKey: `nudge:${conv.id}:${occurrenceId}`,
    ...(controls ? { controlStateKey: controls.stateKey } : {}),
    scenario: buildNudgeAssessmentScenario(
      conv.id,
      context.messages.slice(-20).map((message) => `message.${message.id}`),
    ),
    event: { id: occurrenceId, type: "chat.activity.idle", scopeId: conv.id, subjectId: conv.id },
    evidence,
    existingTasks,
    activeHolds,
    coverage: controls?.coverage ?? { holds: "unknown", ownership: "partial" },
    permissions: {
      scopeIds: [conv.id],
      allowedActions: conv.nudgeAgentId
        ? ["chat.remind", ...(wakeAllowed && params.mode !== "active" ? ["chat.wake"] : [])]
        : [],
    },
    evidenceGaps: controls
      ? [
          ...controls.evidenceGaps,
          "No read tools, observation wake mechanisms or human notification rules are enabled.",
        ]
      : [
          "No authoritative persistent human stop/wait ledger is available. An empty activeHolds array does not establish absence of holds.",
          "Ownership covers only up to 32 chat wake actions, not all tasks. Wake actions cannot receive routed task input.",
          "No read tools, observation wake mechanisms or human notification rules are enabled for this assessment.",
        ],
  };
}
