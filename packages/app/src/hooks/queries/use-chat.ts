import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useChatService } from "../../context/service-context";

export function useChatList() {
  const chat = useChatService();
  return useQuery({
    queryKey: ["chat", "list"],
    queryFn: () => chat.listChats(),
  });
}

export function useChat(id: string) {
  const chat = useChatService();
  return useQuery({
    queryKey: ["chat", "detail", id],
    queryFn: () => chat.getChat(id),
    enabled: !!id,
  });
}

export function useChatMessages(chatId: string, limit?: number) {
  const chat = useChatService();
  return useQuery({
    queryKey: ["chat", "messages", chatId, limit],
    queryFn: () => chat.getHistory(chatId, limit),
    enabled: !!chatId,
  });
}

export function useCreateChat() {
  const chat = useChatService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data?: { type?: "direct" | "group"; name?: string; agentId?: string }) => chat.createChat(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
    },
  });
}

export function useDeleteChat() {
  const chat = useChatService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => chat.deleteChat(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
    },
  });
}

export function useSendMessage() {
  const chat = useChatService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ chatId, content }: { chatId: string; content: string }) => chat.sendMessage(chatId, content),
    onSuccess: (_, { chatId }) => {
      void queryClient.invalidateQueries({ queryKey: ["chat", "messages", chatId] });
      void queryClient.invalidateQueries({ queryKey: ["chat", "list"] });
    },
  });
}
