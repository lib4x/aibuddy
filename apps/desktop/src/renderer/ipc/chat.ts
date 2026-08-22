import type { Preferences } from "@aibuddy/common";
import type { ChatClient } from "@aibuddy/app";

/**
 * Desktop chat client — delegates to the loopback HTTP module (`api.chat`), whose
 * `/api/chats/*` route is mounted over SQLite. Channels (agent teams) now work on
 * desktop: the SQLite chat repo implements the member roster + the team subsystem
 * runs coordination in-process, so the channel/member methods pass straight
 * through. Only per-conversation preferences stay local (no preferenceService
 * injected on desktop → null / no-op so the shared detail panel renders).
 */
export function createChatClient(api: ChatClient): ChatClient {
  return {
    listChats: api.listChats,
    getChat: api.getChat,
    createChat: api.createChat,
    deleteChat: api.deleteChat,
    getHistory: api.getHistory,
    sendMessage: api.sendMessage,

    // Channels / agent teams — served by the loopback over SQLite.
    createChannel: api.createChannel,
    updateChannel: api.updateChannel,
    listMembers: api.listMembers,
    addMember: api.addMember,
    removeUserMember: api.removeUserMember,
    removeAgentMember: api.removeAgentMember,

    // Per-conversation preferences: web-only persistence for now.
    getConversationPreferences: (): Promise<Preferences | null> => Promise.resolve(null),
    saveConversationPreferences: (): Promise<void> => Promise.resolve(),
  };
}
