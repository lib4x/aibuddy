import { describe, expect, it, vi } from "vitest";

import type { ChatConversation } from "@aibuddy/common";
import { aiGenerateStructured } from "@aibuddy/ai";

import { createNudgePolicy, type NudgeContext } from "./nudge-policy";

vi.mock("@aibuddy/ai", () => ({ aiGenerateStructured: vi.fn() }));

const context: NudgeContext = {
  conversation: { id: "conv", name: "Planning", createdBy: "owner", defaultAgentId: "agent" } as ChatConversation,
  messages: [],
  modelId: "test",
  instructions: "Observe.",
};

function verdict(output: unknown): void {
  vi.mocked(aiGenerateStructured).mockResolvedValue({ output } as Awaited<ReturnType<typeof aiGenerateStructured>>);
}

describe("Nudge policy", () => {
  it("represents silence as a normal, reasoned decision", async () => {
    verdict({ verdict: "complete", reason: "already resolved" });
    await expect(createNudgePolicy().evaluate(context)).resolves.toEqual({
      kind: "ignore",
      reason: "already resolved",
    });
  });

  it("restricts actions and downgrades continuation without an accountable owner", async () => {
    verdict({ verdict: "continue_agent", message: "  Finish the summary.  ", reason: "unfinished" });
    const policy = createNudgePolicy();
    await expect(policy.evaluate(context)).resolves.toEqual({
      kind: "act",
      reason: "unfinished",
      action: { kind: "continue_agent", message: "Finish the summary." },
    });
    await expect(
      policy.evaluate({ ...context, conversation: { ...context.conversation, createdBy: null } }),
    ).resolves.toMatchObject({ action: { kind: "suggest_user" } });
  });

  it("propagates invalid output and provider failures rather than silently ignoring", async () => {
    verdict({ verdict: "suggest_user", message: "  ", reason: "test" });
    await expect(createNudgePolicy().evaluate(context)).rejects.toThrow("requires a message");
    vi.mocked(aiGenerateStructured).mockRejectedValueOnce(new Error("provider offline"));
    await expect(createNudgePolicy().evaluate(context)).rejects.toThrow("provider offline");
  });
});
