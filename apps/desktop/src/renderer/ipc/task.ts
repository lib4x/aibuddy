import type { TaskClient } from "@aibuddy/app";

export function createTaskClient(): TaskClient {
  return {
    list: (options) => window.electron.invoke("task:list", options),
    get: (id) => window.electron.invoke("task:get", id),
    create: (data) => window.electron.invoke("task:create", data),
    update: (id, data) => window.electron.invoke("task:update", id, data),
    remove: (id) => window.electron.invoke("task:remove", id),
    getMessages: (id, options) => window.electron.invoke("task:getMessages", id, options),
    setMessageFeedback: (id, messageId, feedback) =>
      window.electron.invoke("task:setMessageFeedback", id, messageId, feedback),
    abort: (id) => window.electron.invoke("task:abort", id),
    stream: (id, content) => window.electron.invoke("task:stream", id, content),
    readArtifact: (id, path) => window.electron.invoke("task:readArtifact", id, path),
  };
}
