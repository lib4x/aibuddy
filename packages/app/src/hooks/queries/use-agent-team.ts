import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAgentTeamClientOptional } from "../../context/service-context";

/**
 * 专家团 catalogue. The client is web-only for now (desktop omits the route), so
 * both read hooks gate on its presence — on desktop the query stays disabled and
 * the caller shows a "coming soon" state instead of erroring. The write hooks are
 * only reachable from web-only editor routes.
 */
export function useAgentTeamList() {
  const client = useAgentTeamClientOptional();
  return useQuery({
    queryKey: ["agentTeam", "list"],
    queryFn: () => client!.listAgentTeams(),
    enabled: Boolean(client),
  });
}

export function useAgentTeam(idOrSlug: string) {
  const client = useAgentTeamClientOptional();
  return useQuery({
    queryKey: ["agentTeam", "detail", idOrSlug],
    queryFn: () => client!.getAgentTeam(idOrSlug),
    enabled: Boolean(client) && Boolean(idOrSlug),
  });
}

export function useCreateAgentTeam() {
  const client = useAgentTeamClientOptional();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Parameters<NonNullable<typeof client>["createAgentTeam"]>[0]) => client!.createAgentTeam(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agentTeam", "list"] });
    },
  });
}

export function useUpdateAgentTeam() {
  const client = useAgentTeamClientOptional();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      idOrSlug,
      data,
    }: {
      idOrSlug: string;
      data: Parameters<NonNullable<typeof client>["updateAgentTeam"]>[1];
    }) => client!.updateAgentTeam(idOrSlug, data),
    onSuccess: (_, { idOrSlug }) => {
      void queryClient.invalidateQueries({ queryKey: ["agentTeam", "detail", idOrSlug] });
      void queryClient.invalidateQueries({ queryKey: ["agentTeam", "list"] });
    },
  });
}

export function useDeleteAgentTeam() {
  const client = useAgentTeamClientOptional();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (idOrSlug: string) => client!.deleteAgentTeam(idOrSlug),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["agentTeam", "list"] });
    },
  });
}
