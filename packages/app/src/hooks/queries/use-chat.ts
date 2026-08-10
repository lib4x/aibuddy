import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { Preferences } from "@aibuddy/common";

import type { AddChannelMemberData, CreateChannelData, UpdateChannelData } from "@/contracts/chat.contract";

import { useChatClient } from "../../context/service-context";

export function useChatList() {
  const chat = useChatClient();
  return useQuery({
    queryKey: ["chat", "list"],
    queryFn: () => chat.listChats(),
  });
}

export function useChat(id: string) {
  const chat = useChatClient();
  return useQuery({
    queryKey: ["chat", "detail", id],
    queryFn: () => chat.getChat(id),
    enabled: !!id,
  });
}

export function useConversationPreferences(conversationId: string) {
  const chat = useChatClient();
  return useQuery({
    queryKey: ["chat", "preferences", conversationId],
    queryFn: () => chat.getConversationPreferences(conversationId),
    enabled: !!conversationId,
  });
}

export function useSaveConversationPreferences(conversationId: string) {
  const chat = useChatClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (preferences: Preferences) => chat.saveConversationPreferences(conversationId, preferences),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "preferences", conversationId] });
    },
  });
}

export function useChatMessages(chatId: string, limit?: number) {
  const chat = useChatClient();
  return useQuery({
    queryKey: ["chat", "messages", chatId, limit],
    queryFn: () => chat.getHistory(chatId, limit),
    enabled: !!chatId,
  });
}

export function useCreateChat() {
  const chat = useChatClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data?: { type?: "direct" | "group"; name?: string; agentId?: string }) => chat.createChat(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
    },
  });
}

export function useDeleteChat() {
  const chat = useChatClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => chat.deleteChat(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
    },
  });
}

export function useSendMessage() {
  const chat = useChatClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ chatId, content }: { chatId: string; content: string }) => chat.sendMessage(chatId, content),
    onSuccess: (_, { chatId }) => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "messages", chatId] });
      void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
    },
  });
}

// ─── Channels ─────────────────────────────────────────────────────────────

export function useCreateChannel() {
  const chat = useChatClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateChannelData) => chat.createChannel(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
    },
  });
}

export function useUpdateChannel() {
  const chat = useChatClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ channelId, data }: { channelId: string; data: UpdateChannelData }) =>
      chat.updateChannel(channelId, data),
    onSuccess: (_, { channelId }) => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "detail", channelId] });
      void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
    },
  });
}

export function useChannelMembers(channelId: string) {
  const chat = useChatClient();
  return useQuery({
    queryKey: ["chat", "members", channelId],
    queryFn: () => chat.listMembers(channelId),
    enabled: !!channelId,
  });
}

export function useAddChannelMember() {
  const chat = useChatClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ channelId, data }: { channelId: string; data: AddChannelMemberData }) =>
      chat.addMember(channelId, data),
    onSuccess: (_, { channelId }) => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "members", channelId] });
      // Conversation detail embeds agent members for MessageRow's sender lookup;
      // invalidate so newly-added agents resolve to their real name immediately.
      void queryClient.invalidateQueries({ queryKey: ["chat", "detail", channelId] });
    },
  });
}

export function useRemoveChannelMember() {
  const chat = useChatClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ channelId, target }: { channelId: string; target: { userId: string } | { agentId: string } }) =>
      "userId" in target
        ? chat.removeUserMember(channelId, target.userId)
        : chat.removeAgentMember(channelId, target.agentId),
    onSuccess: (_, { channelId }) => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "members", channelId] });
      void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["chat", "detail", channelId] });
    },
  });
}
