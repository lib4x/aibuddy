import type { McpServer, McpServerInput } from "@zapvol/common";
import type { McpService } from "@zapvol/app";

export function createDesktopMcpService(): McpService {
  return {
    listServers: (): Promise<McpServer[]> => window.electron.invoke("mcp:listServers"),
    getServer: (id: string): Promise<McpServer> => window.electron.invoke("mcp:getServer", id),
    addServer: (input: McpServerInput): Promise<McpServer> => window.electron.invoke("mcp:addServer", input),
    updateServer: (id, updates): Promise<McpServer> => window.electron.invoke("mcp:updateServer", id, updates),
    removeServer: (id: string): Promise<void> => window.electron.invoke("mcp:removeServer", id),
  };
}
