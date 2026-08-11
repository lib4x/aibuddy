import { contextBridge, ipcRenderer } from "electron";

const ALLOWED_INVOKE = [
  // Vault (unlock gate — only surface available before unlock)
  "vault:status",
  "vault:setup",
  "vault:unlock",
  "vault:changePasscode",
  // Agent (stream)
  "agent:run",
  "agent:abort",
  // Agent (CRUD)
  "agent:list",
  "agent:list-all",
  "agent:get",
  "agent:create",
  "agent:update",
  "agent:delete",
  // Task
  "task:list",
  "task:get",
  "task:create",
  "task:update",
  "task:remove",
  "task:getMessages",
  "task:setMessageFeedback",
  "task:abort",
  "task:stream",
  "task:readArtifact",
  // Chat
  "chat:list",
  "chat:get",
  "chat:create",
  "chat:delete",
  "chat:getHistory",
  "chat:sendMessage",
  // Model
  "model:list",
  "model:get",
  "model:listUser",
  "model:addUser",
  "model:updateUser",
  "model:removeUser",
  "model:lookup",
  // User
  "user:getProfile",
  "user:updateProfile",
  "user:updatePassword",
  "user:updateAvatar",
  // Deliverables
  "deliverables:list",
  "deliverables:deliveries",
  "deliverables:content",
  "deliverables:raw",
  // MCP
  "mcp:listServers",
  "mcp:getServer",
  "mcp:addServer",
  "mcp:updateServer",
  "mcp:setServerEnabled",
  "mcp:removeServer",
  "mcp:installServer",
  "mcp:discoverTools",
  "mcp:discoverTransport",
  "mcp:saveCredential",
  "mcp:deleteCredential",
  "mcp:listServerTools",
  "mcp:refreshServerTools",
  "mcp:updateToolSettings",
  // Browser Extension
  "browser-extension:getPairingToken",
  // Window controls
  "window:minimize",
  "window:maximize",
  "window:close",
  "window:isMaximized",
];

const ALLOWED_ON = ["agent:chunk", "agent:done", "agent:error"];

// Track wrapper → original mapping so `off` can remove the correct listener
const listenerMap = new WeakMap<(...args: unknown[]) => void, (...args: unknown[]) => void>();

contextBridge.exposeInMainWorld("electron", {
  invoke: (channel: string, ...args: unknown[]) => {
    if (!ALLOWED_INVOKE.includes(channel)) throw new Error(`IPC channel not allowed: ${channel}`);
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel: string, callback: (...args: unknown[]) => void) => {
    if (!ALLOWED_ON.includes(channel)) throw new Error(`IPC channel not allowed: ${channel}`);
    const wrapper = (_event: unknown, ...args: unknown[]) => callback(...args);
    listenerMap.set(callback, wrapper);
    ipcRenderer.on(channel, wrapper);
  },
  off: (channel: string, callback: (...args: unknown[]) => void) => {
    if (!ALLOWED_ON.includes(channel)) throw new Error(`IPC channel not allowed: ${channel}`);
    const wrapper = listenerMap.get(callback);
    if (wrapper) {
      ipcRenderer.removeListener(channel, wrapper);
      listenerMap.delete(callback);
    }
  },
});
