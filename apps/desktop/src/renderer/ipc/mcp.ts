import type { McpService } from "@zapvol/app";

export function createMcpService(): McpService {
  return {
    listServers: () => window.electron.invoke("mcp:listServers"),
    getServer: (id) => window.electron.invoke("mcp:getServer", id),
    addServer: (input) => window.electron.invoke("mcp:addServer", input),
    updateServer: (id, updates) => window.electron.invoke("mcp:updateServer", id, updates),
    removeServer: (id) => window.electron.invoke("mcp:removeServer", id),
    installServer: (input) => window.electron.invoke("mcp:installServer", input),
    discoverTools: (serverId) => window.electron.invoke("mcp:discoverTools", serverId),
    discoverTransport: (transport) => window.electron.invoke("mcp:discoverTransport", transport),
    saveCredential: (input) => window.electron.invoke("mcp:saveCredential", input),
    deleteCredential: (mcpServerId) => window.electron.invoke("mcp:deleteCredential", mcpServerId),
    listServerTools: (serverId) => window.electron.invoke("mcp:listServerTools", serverId),
    refreshServerTools: (serverId) => window.electron.invoke("mcp:refreshServerTools", serverId),
    updateToolSettings: (serverId, settings) => window.electron.invoke("mcp:updateToolSettings", serverId, settings),
  };
}
