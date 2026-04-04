import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAgentPromptService } from "../../context/service-context";

export function useAgentPromptList(agentId: string) {
  const svc = useAgentPromptService();
  return useQuery({
    queryKey: ["agent-prompt", "list", agentId],
    queryFn: () => svc.listPrompts(agentId),
    enabled: !!agentId,
  });
}

export function useAgentPrompt(agentId: string, promptId: string) {
  const svc = useAgentPromptService();
  return useQuery({
    queryKey: ["agent-prompt", "detail", agentId, promptId],
    queryFn: () => svc.getPrompt(agentId, promptId),
    enabled: !!agentId && !!promptId,
  });
}

export function useCreateAgentPrompt() {
  const svc = useAgentPromptService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, data }: { agentId: string; data: Parameters<typeof svc.createPrompt>[1] }) =>
      svc.createPrompt(agentId, data),
    onSuccess: (_, { agentId }) => {
      void queryClient.invalidateQueries({ queryKey: ["agent-prompt", "list", agentId] });
      void queryClient.invalidateQueries({ queryKey: ["agent", "detail", agentId] });
    },
  });
}

export function useUpdateAgentPrompt() {
  const svc = useAgentPromptService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentId,
      promptId,
      data,
    }: {
      agentId: string;
      promptId: string;
      data: Parameters<typeof svc.updatePrompt>[2];
    }) => svc.updatePrompt(agentId, promptId, data),
    onSuccess: (_, { agentId, promptId }) => {
      void queryClient.invalidateQueries({ queryKey: ["agent-prompt", "detail", agentId, promptId] });
      void queryClient.invalidateQueries({ queryKey: ["agent-prompt", "list", agentId] });
    },
  });
}

export function usePublishAgentPrompt() {
  const svc = useAgentPromptService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      agentId,
      promptId,
      data,
    }: {
      agentId: string;
      promptId: string;
      data: Parameters<typeof svc.publishPrompt>[2];
    }) => svc.publishPrompt(agentId, promptId, data),
    onSuccess: (_, { agentId, promptId }) => {
      void queryClient.invalidateQueries({ queryKey: ["agent-prompt", "detail", agentId, promptId] });
      void queryClient.invalidateQueries({ queryKey: ["agent-prompt", "list", agentId] });
      void queryClient.invalidateQueries({ queryKey: ["agent", "detail", agentId] });
    },
  });
}

export function useActivateAgentPrompt() {
  const svc = useAgentPromptService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, promptId }: { agentId: string; promptId: string }) => svc.activatePrompt(agentId, promptId),
    onSuccess: (_, { agentId }) => {
      void queryClient.invalidateQueries({ queryKey: ["agent-prompt", "list", agentId] });
      void queryClient.invalidateQueries({ queryKey: ["agent", "detail", agentId] });
    },
  });
}

export function useDeleteAgentPrompt() {
  const svc = useAgentPromptService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, promptId }: { agentId: string; promptId: string }) => svc.deletePrompt(agentId, promptId),
    onSuccess: (_, { agentId }) => {
      void queryClient.invalidateQueries({ queryKey: ["agent-prompt", "list", agentId] });
    },
  });
}

export function usePromptAI() {
  const svc = useAgentPromptService();
  return useMutation({
    mutationFn: ({ agentId, data }: { agentId: string; data: Parameters<typeof svc.aiAction>[1] }) =>
      svc.aiAction(agentId, data),
  });
}
