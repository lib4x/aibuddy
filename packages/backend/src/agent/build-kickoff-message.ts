import type { ZapvolMessage } from "@zapvol/common";

/**
 * Build a synthetic user-role `ZapvolMessage` for an internal-only kickoff —
 * subagent and team-member rounds have no real user input, so the AI SDK's
 * "non-empty messages" requirement is satisfied with a single text part wrapping
 * the parent-supplied prompt.
 *
 * Metadata fields are type-compliance ballast (`UserMetadata` requires them) —
 * they're stripped during UIMessage → ModelMessage conversion and never reach
 * the LLM. The `id` should be a stable identifier so cache keys / audit log
 * cross-references survive across rounds (typically the spawning toolCallId).
 */
export function buildKickoffMessage(params: { id: string; text: string; modelId: string }): ZapvolMessage {
  return {
    id: params.id,
    role: "user",
    parts: [{ type: "text", text: params.text }],
    metadata: {
      modelId: params.modelId,
      createdAt: Date.now(),
      modelProvider: "platform",
      useMicrophone: false,
    },
  };
}
