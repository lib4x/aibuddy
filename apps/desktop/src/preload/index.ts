import { contextBridge, ipcRenderer } from "electron";

const ALLOWED_INVOKE = [
  // Agent (CRUD) — only list-all stays on IPC; the rest is served by the loopback.
  // (Agent streaming moved to loopback SSE: POST /api/tasks/:id/messages.)
  "agent:list-all",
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
  // Deliverables — only raw bytes stay on IPC; list/content served by the loopback.
  "deliverables:raw",
  // Window controls
  "window:minimize",
  "window:maximize",
  "window:close",
  "window:isMaximized",
];

// No push channels: agent streaming moved to loopback SSE; schedule fires run in main.
const ALLOWED_ON: string[] = [];

// Track wrapper → original mapping so `off` can remove the correct listener
const listenerMap = new WeakMap<(...args: unknown[]) => void, (...args: unknown[]) => void>();

contextBridge.exposeInMainWorld("electron", {
  /** This launch's loopback API token — the renderer sends it on every loopback request. */
  localApiToken: ipcRenderer.sendSync("local-api:token") as string,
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
