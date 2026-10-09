/**
 * agent-prompt-service authorization — prompt versions are gated exactly like editing the expert itself.
 *
 * Regression guard for the hole where every /api/agents/:agentId/prompts route only checked "logged in":
 * any user could read drafts of, publish, activate or delete versions on any expert. Now only the owner (or an
 * admin; system experts have owner null, so admins only) gets through, and the resolved agent id — not the raw
 * id-or-slug from the URL — is what reaches the repository.
 */

import { describe, expect, it, vi } from "vitest";

import type { AgentDetail, AgentPrompt } from "@aibuddy/common";

import type { AgentPromptRepository } from "../../repositories/agent-prompt-repository";
import type { AgentRepository } from "../../repositories/agent-repository";
import { createAgentPromptService } from "../agent/agent-prompt";
import { createAgentService } from "../agent/agent-service";

const OWNER = "user-owner";
const STRANGER = "user-stranger";

const agents: Record<string, Pick<AgentDetail, "id" | "slug" | "ownerId" | "isBuiltin">> = {
  personal: { id: "agent-personal", slug: "my-coach", ownerId: OWNER, isBuiltin: false },
  system: { id: "agent-system", slug: "job-coach", ownerId: null, isBuiltin: true },
};

function makeService() {
  const agentRepo: Partial<AgentRepository> = {
    async get(idOrSlug) {
      const hit = Object.values(agents).find((a) => a.id === idOrSlug || a.slug === idOrSlug);
      return (hit as AgentDetail | undefined) ?? null;
    },
  };
  const prompt = { id: "prompt-1", status: "draft" } as AgentPrompt;
  const repo = {
    list: vi.fn(async () => [prompt]),
    get: vi.fn(async () => prompt),
    create: vi.fn(async () => prompt),
    update: vi.fn(async () => prompt),
    publish: vi.fn(async () => ({ ...prompt, status: "published" }) as AgentPrompt),
    activateOnAgent: vi.fn(async () => {}),
    getActivePromptId: vi.fn(async () => null),
    remove: vi.fn(async () => true),
    nextVersion: vi.fn(async () => 2),
  } satisfies AgentPromptRepository;
  const service = createAgentPromptService(repo, createAgentService(agentRepo as AgentRepository));
  return { service, repo };
}

describe("agent-prompt-service authorization", () => {
  it("rejects every operation from a user who does not own the expert", async () => {
    const { service, repo } = makeService();
    const calls = [
      service.list(STRANGER, false, "agent-personal"),
      service.get(STRANGER, false, "agent-personal", "prompt-1"),
      service.create(STRANGER, false, "agent-personal", { content: "x" }),
      service.update(STRANGER, false, "agent-personal", "prompt-1", { note: "x" }),
      service.publish(STRANGER, false, "agent-personal", "prompt-1", true),
      service.activate(STRANGER, false, "agent-personal", "prompt-1"),
      service.remove(STRANGER, false, "agent-personal", "prompt-1"),
    ];
    for (const call of calls) await expect(call).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const fn of Object.values(repo)) expect(fn).not.toHaveBeenCalled();
  });

  it("keeps system experts admin-only", async () => {
    const { service } = makeService();
    await expect(service.list(OWNER, false, "agent-system")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(service.list("user-admin", true, "agent-system")).resolves.toHaveLength(1);
  });

  it("lets the owner through and hands the repository the resolved agent id, not the URL slug", async () => {
    const { service, repo } = makeService();
    await service.list(OWNER, false, "my-coach");
    expect(repo.list).toHaveBeenCalledWith("agent-personal");

    await service.create(OWNER, false, "my-coach", { content: "v2", publish: true, activate: true });
    expect(repo.create).toHaveBeenCalledWith("agent-personal", OWNER, expect.objectContaining({ version: 2 }));
    expect(repo.activateOnAgent).toHaveBeenCalledWith("agent-personal", "prompt-1");
  });

  it("reports an unknown expert as not found", async () => {
    const { service } = makeService();
    await expect(service.list(OWNER, false, "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
