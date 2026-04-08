import { Hono } from "hono";

import { chatMessagesQuerySchema, createConversationSchema, sendMessageSchema } from "@zapvol/common";
import { createChatService } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createChatRepository } from "@/repositories/chat-repository";

const app = new Hono<AppEnv>();
const chatService = createChatService(createChatRepository(db), createLogger("chat"));

// GET /api/chats
app.get(
  "/",
  h({ auth: true }, async ({ user }) => {
    return chatService.list(user.id);
  }),
);

// POST /api/chats
app.post(
  "/",
  h({ auth: true, body: createConversationSchema, status: 201 }, async ({ user, body }) => {
    return chatService.create(user.id, body);
  }),
);

// GET /api/chats/:id
app.get(
  "/:id",
  h({ auth: true }, async ({ user, params }) => {
    return chatService.get(user.id, params.id);
  }),
);

// DELETE /api/chats/:id
app.delete(
  "/:id",
  h({ auth: true }, async ({ user, params }) => {
    return chatService.remove(user.id, params.id);
  }),
);

// GET /api/chats/:id/messages
app.get(
  "/:id/messages",
  h({ auth: true, query: chatMessagesQuerySchema }, async ({ user, params, validQuery }) => {
    return chatService.getMessages(user.id, params.id, validQuery);
  }),
);

// POST /api/chats/:id/messages
app.post(
  "/:id/messages",
  h({ auth: true, body: sendMessageSchema, status: 201 }, async ({ user, params, body }) => {
    return chatService.sendMessage(user.id, params.id, body.content);
  }),
);

export default app;
