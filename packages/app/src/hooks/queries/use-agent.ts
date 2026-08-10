import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { TOOL_NAME_TEAM } from "@aibuddy/common/ai/constants";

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

/**
 * True when `idOrSlug` resolves to an agent whose tools are an EXPLICIT subset
 * that omits the Team tool — so as a channel's main agent it can't dispatch a
 * team and will only answer directly. `null` / `["*"]` / empty tools inherit the
 * tier default and are treated as "probably fine" (no warning). Returns false
 * while loading or when no id is given.
 */
export function useAgentLacksTeamTool(idOrSlug: string | null): boolean {
  const { data } = useAgent(idOrSlug ?? "");
  const tools = data?.tools;
  return Array.isArray(tools) && tools.length > 0 && !tools.includes(TOOL_NAME_TEAM) && !tools.includes("*");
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
