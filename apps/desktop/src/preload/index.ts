import { contextBridge, ipcRenderer } from "electron";

const ALLOWED_INVOKE = [
  // Agent
  "agent:run",
  "agent:abort",
  // Task
  "task:list",
  "task:get",
  "task:create",
  "task:update",
  "task:remove",
  "task:getMessages",
  "task:abort",
  "task:stream",
  // Chat
  "chat:list",
  "chat:get",
  "chat:create",
  "chat:delete",
  "chat:getHistory",
  "chat:sendMessage",
  // API Key
  "apiKey:list",
  "apiKey:add",
  "apiKey:update",
  "apiKey:remove",
  "apiKey:validate",
  // Model
  "model:list",
  "model:get",
  // User
  "user:getProfile",
  "user:updateProfile",
  "user:updatePassword",
  "user:updateAvatar",
  // Project
  "project:list",
  "project:get",
  "project:create",
  "project:update",
  "project:remove",
  // MCP
  "mcp:listServers",
  "mcp:getServer",
  "mcp:addServer",
  "mcp:updateServer",
  "mcp:removeServer",
  // Skill
  "skill:list",
  "skill:detail",
  "skill:file",
  "skill:toggle",
  "skill:install",
  "skill:update",
  "skill:remove",
  // Credit
  "credit:getBalance",
  "credit:getHistory",
  "credit:getSubscription",
  // Window controls
  "window:minimize",
  "window:maximize",
  "window:close",
  "window:isMaximized",
];

const ALLOWED_ON = ["agent:chunk", "agent:done", "agent:error"];

contextBridge.exposeInMainWorld("electron", {
  invoke: (channel: string, ...args: unknown[]) => {
    if (!ALLOWED_INVOKE.includes(channel)) throw new Error(`IPC channel not allowed: ${channel}`);
    return ipcRenderer.invoke(channel, ...args);
  },
  on: (channel: string, callback: (...args: unknown[]) => void) => {
    if (!ALLOWED_ON.includes(channel)) throw new Error(`IPC channel not allowed: ${channel}`);
    ipcRenderer.on(channel, (_event, ...args) => callback(...args));
  },
  off: (channel: string, callback: (...args: unknown[]) => void) => {
    if (!ALLOWED_ON.includes(channel)) throw new Error(`IPC channel not allowed: ${channel}`);
    ipcRenderer.removeListener(channel, callback);
  },
});
