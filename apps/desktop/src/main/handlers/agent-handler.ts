import type { UIMessage } from "ai";
import { convertToModelMessages } from "ai";
import { eq } from "drizzle-orm";
import { ipcMain, type BrowserWindow } from "electron";

import { ALL_TOOL_KEYS, buildAgentStream, registerCoreTools, zapvolContextSchema } from "@zapvol/agent-core";
import { NodeSandbox } from "@zapvol/sandbox";

import type { DesktopDatabase } from "../db";
import { message, task } from "../db/schema";
import { loadProviderKeys } from "./api-key-handler";

/** Map of taskId → AbortController for active agent runs */
const activeRuns = new Map<string, AbortController>();

/** Register tools once at module load */
let toolsRegistered = false;

function ensureToolsRegistered() {
  if (toolsRegistered) return;
  registerCoreTools();
  toolsRegistered = true;
}

/**
 * Pipe a ReadableStream<UIMessageChunk> to the renderer as SSE-formatted IPC events.
 *
 * The stream from buildAgentStream contains UIMessageChunk objects.
 * We serialize each chunk to SSE format (`data: {...}\n\n`) matching
 * what createUIMessageStreamResponse would produce, then send via IPC.
 */
async function pipeStreamToRenderer(stream: ReadableStream, win: BrowserWindow, taskId: string) {
  const reader = stream.getReader();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      // Each chunk is a UIMessageChunk object — serialize to SSE format
      const sseChunk = `data: ${JSON.stringify(value)}\n\n`;
      win.webContents.send("agent:chunk", sseChunk);
    }

    // Send the SSE done marker, then signal completion
    win.webContents.send("agent:chunk", "data: [DONE]\n\n");
    win.webContents.send("agent:done", { taskId });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Agent stream failed";
    win.webContents.send("agent:error", { error: message, taskId });
  } finally {
    reader.releaseLock();
    activeRuns.delete(taskId);
  }
}

export function registerAgentHandlers(db: DesktopDatabase, getWindow: () => BrowserWindow | null) {
  ensureToolsRegistered();

  ipcMain.handle("agent:run", async (_event, params: { messages: UIMessage[]; chatId: string; modelId?: string }) => {
    const win = getWindow();
    if (!win) return;

    const { messages, chatId: taskId, modelId } = params;

    // Abort any existing run for this task
    const existing = activeRuns.get(taskId);
    if (existing) {
      existing.abort();
      activeRuns.delete(taskId);
    }

    const abortController = new AbortController();
    activeRuns.set(taskId, abortController);

    try {
      // Build context with sandbox
      const sandbox = new NodeSandbox(taskId);
      await sandbox.ensureReady();

      const context = zapvolContextSchema.parse({
        taskId,
        userId: "local-user",
        sandbox,
      });

      // Convert UI messages to model messages
      const modelMessages = await convertToModelMessages(messages);
      const assistantMessageId = crypto.randomUUID();

      // Load stored BYOK keys
      const providerKeys = loadProviderKeys(db);

      // Build and run the agent stream
      const { stream, agentResult } = await buildAgentStream({
        context,
        messages,
        initialModelMessages: modelMessages,
        initialMessageCount: messages.length,
        assistantMessageId,
        toolKeys: [...ALL_TOOL_KEYS],
        abortSignal: abortController.signal,
        modelId,
        providerKeys: Object.keys(providerKeys).length > 0 ? providerKeys : undefined,
      });

      // Pipe stream chunks to renderer via IPC (fire-and-forget)
      void pipeStreamToRenderer(stream!, win, taskId);

      // Persist assistant message after stream completes
      void agentResult.text.then(async (text) => {
        try {
          const now = Date.now();

          // Get current message count
          const row = db.select({ messageCount: task.messageCount }).from(task).where(eq(task.id, taskId)).get();
          const currentCount = row?.messageCount ?? 0;
          const sequenceNumber = currentCount + 1;

          // Insert assistant message
          db.insert(message)
            .values({
              id: assistantMessageId,
              taskId,
              role: "assistant",
              parts: JSON.stringify([{ type: "text", text }]),
              metadata: null,
              compression: null,
              sequenceNumber,
              createdAt: now,
            })
            .run();

          // Update task counts
          db.update(task)
            .set({
              messageCount: sequenceNumber,
              lastMessageAt: now,
              updatedAt: now,
            })
            .where(eq(task.id, taskId))
            .run();
        } catch {
          // Persistence failure should not crash the app
        }
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : "Failed to start agent";
      win.webContents.send("agent:error", { error: errorMessage, taskId });
      activeRuns.delete(taskId);
    }
  });

  ipcMain.handle("agent:abort", async (_event, chatId: string) => {
    const controller = activeRuns.get(chatId);
    if (controller) {
      controller.abort();
      activeRuns.delete(chatId);
    }
  });
}
