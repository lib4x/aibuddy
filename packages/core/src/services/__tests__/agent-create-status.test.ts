import { describe, expect, it, vi } from "vitest";

import type { AgentDetail } from "@aibuddy/common";

import type { AgentRepository } from "../../repositories/agent-repository";
import { createAgentService } from "../agent/agent-service";

describe("expert initial publication status", () => {
  function setup() {
    const create = vi.fn(async () => ({ id: "expert" }) as AgentDetail);
    const repo: Partial<AgentRepository> = { findBySlug: async () => null, create };
    return { create, service: createAgentService(repo as AgentRepository) };
  }

  it("keeps a Studio expert unpublished when requested", async () => {
    const { create, service } = setup();
    await service.create("admin", true, { slug: "reviewer", name: "Reviewer", isActive: false });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ isActive: false, ownerId: null }));
  });

  it("preserves the existing default for other creation clients", async () => {
    const { create, service } = setup();
    await service.create("owner", false, { slug: "reviewer", name: "Reviewer" });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ isActive: true, ownerId: "owner" }));
  });
});
