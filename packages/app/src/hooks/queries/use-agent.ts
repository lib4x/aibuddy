import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAgentClient } from "../../context/service-context";

export function useAgentList() {
  const agent = useAgentClient();
  return useQuery({
    queryKey: ["agent", "list"],
    queryFn: () => agent.listAgents(),
  });
}

export function useAllAgentList() {
  const agent = useAgentClient();
  return useQuery({
    queryKey: ["agent", "list", "all"],
    queryFn: () => agent.listAllAgents(),
  });
}

export function useAgent(idOrSlug: string) {
  const agent = useAgentClient();
  return useQuery({
    queryKey: ["agent", "detail", idOrSlug],
    queryFn: () => agent.getAgent(idOrSlug),
    enabled: !!idOrSlug,
  });
}

export function useUpdateAgent() {
  const agent = useAgentClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ idOrSlug, data }: { idOrSlug: string; data: Parameters<typeof agent.updateAgent>[1] }) =>
      agent.updateAgent(idOrSlug, data),
    onSuccess: (_, { idOrSlug }) => {
      void queryClient.invalidateQueries({ queryKey: ["agent", "detail", idOrSlug] });
      void queryClient.invalidateQueries({ queryKey: ["agent", "list"] });
    },
  });
}

export function useCreateAgent() {
  const agent = useAgentClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<typeof agent.createAgent>[0]) => agent.createAgent(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent", "list"] });
    },
  });
}

export function useDeleteAgent() {
  const agent = useAgentClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (idOrSlug: string) => agent.deleteAgent(idOrSlug),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agent", "list"] });
    },
  });
}
