import { describe, expect, it, vi } from "vitest";

import type { McpServer } from "@aibuddy/common";

import type { McpRepository } from "../../repositories/mcp-repository";
import { createMcpService } from "../mcp-service";

function setup(installed: boolean, published: boolean) {
  const install = vi.fn();
  const save = vi.fn();
  const server = { scope: "system", installed, published } as McpServer;
  const repo = {
    getServer: async () => server,
    installServer: install,
    saveCredential: save,
  } as unknown as McpRepository;
  return { service: createMcpService(repo), install, save };
}
describe("unpublished system connector access", () => {
  it("blocks new installations and direct credential writes", async () => {
    const { service, install, save } = setup(false, false);
    await expect(service.installServer("user", "server", {})).rejects.toThrow(/no longer available/);
    await expect(service.saveCredential("user", "server", {})).rejects.toThrow(/no longer available/);
    expect(install).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
  it("allows an existing user to renew credentials after unpublishing", async () => {
    const { service, install, save } = setup(true, false);
    await service.installServer("user", "server", { token: "renewed" });
    await service.saveCredential("user", "server", { token: "renewed" });
    expect(install).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledOnce();
  });
  it("allows new users to install a published connector", async () => {
    const { service, install } = setup(false, true);
    await service.installServer("user", "server", {});
    expect(install).toHaveBeenCalledOnce();
  });
});
