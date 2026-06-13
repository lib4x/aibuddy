import { Hono } from "hono";

import {
  addChannelMemberSchema,
  chatMessagesQuerySchema,
  createChannelSchema,
  createConversationSchema,
  preferencesSchema,
  sendMessageSchema,
  updateChannelSchema,
} from "@zapvol/common";
import { createChatService, createPreferenceService, type NudgeScheduler } from "@zapvol/backend";

import { h } from "@/lib/h";
import { createLogger } from "@/lib/logger";
import type { AppEnv } from "@/lib/types";
import { db } from "@/db";
import { createChatRepository } from "@/repositories/chat-repository";
import { createPreferenceRepository } from "@/repositories/preference-repository";

export interface ChatsRouteDeps {
  /** Pass the BullMQ-backed scheduler when Redis is configured; null disables nudge arming on REST writes. */
  nudgeScheduler: NudgeScheduler | null;
}

export function createChatsRoute(deps: ChatsRouteDeps) {
  const app = new Hono<AppEnv>();
  const chatService = createChatService(createChatRepository(db), createLogger("chat"), {
    nudgeScheduler: deps.nudgeScheduler,
  });
  const preferenceService = createPreferenceService(createPreferenceRepository(db));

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

  // ─── Channel routes (declared BEFORE /:id to avoid conflicts) ────────────────

  // POST /api/chats/channels
  app.post(
    "/channels",
    h({ auth: true, body: createChannelSchema, status: 201 }, async ({ user, body }) => {
      return chatService.createChannel(user.id, body);
    }),
  );

  // GET /api/chats/:id/preferences — this conversation's preference override (latest), null if unset
  app.get(
    "/:id/preferences",
    h({ auth: true }, async ({ user, params }) => {
      await chatService.get(user.id, params.id); // authorize: throws if not a member
      return preferenceService.findConversationOverride(params.id);
    }),
  );

  // PUT /api/chats/:id/preferences — append a new conversation override revision
  app.put(
    "/:id/preferences",
    h({ auth: true, body: preferencesSchema }, async ({ user, params, body }) => {
      await chatService.get(user.id, params.id); // authorize: throws if not a member
      await preferenceService.saveConversationOverride(user.id, params.id, body);
      return { ok: true };
    }),
  );

  // PATCH /api/chats/channels/:id
  app.patch(
    "/channels/:id",
    h({ auth: true, body: updateChannelSchema }, async ({ user, params, body }) => {
      await chatService.updateChannel(user.id, params.id, body);
      return { ok: true };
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

  // ─── Member routes ───────────────────────────────────────────────────────────

  // GET /api/chats/:id/members
  app.get(
    "/:id/members",
    h({ auth: true }, async ({ user, params }) => {
      return chatService.listMembers(user.id, params.id);
    }),
  );

  // POST /api/chats/:id/members
  app.post(
    "/:id/members",
    h({ auth: true, body: addChannelMemberSchema, status: 201 }, async ({ user, params, body }) => {
      await chatService.addMember(user.id, params.id, body);
      return { ok: true };
    }),
  );

  // DELETE /api/chats/:id/members/users/:userId
  app.delete(
    "/:id/members/users/:userId",
    h({ auth: true }, async ({ user, params }) => {
      await chatService.removeMember(user.id, params.id, { userId: params.userId });
      return { ok: true };
    }),
  );

  // DELETE /api/chats/:id/members/agents/:agentId
  app.delete(
    "/:id/members/agents/:agentId",
    h({ auth: true }, async ({ user, params }) => {
      await chatService.removeMember(user.id, params.id, { agentId: params.agentId });
      return { ok: true };
    }),
  );

  return app;
}
