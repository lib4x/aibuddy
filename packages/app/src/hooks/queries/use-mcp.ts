import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { McpToolPermission, McpTransportConfig } from "@aibuddy/common";

import { useMcpClient } from "../../context/service-context";

export function useMcpServerList() {
  const mcp = useMcpClient();
  return useQuery({
    queryKey: ["mcp", "servers"],
    queryFn: () => mcp.listServers(),
  });
}

export function useMcpServer(id: string) {
  const mcp = useMcpClient();
  return useQuery({
    queryKey: ["mcp", "server", id],
    queryFn: () => mcp.getServer(id),
    enabled: !!id,
  });
}

export function useAddMcpServer() {
  const mcp = useMcpClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      displayName: string;
      description?: string;
      icon?: string;
      transport: McpTransportConfig;
    }) => mcp.addServer(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["mcp", "servers"] });
    },
  });
}

export function useUpdateMcpServer() {
  const mcp = useMcpClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...updates
    }: {
      id: string;
      displayName?: string;
      description?: string;
      icon?: string;
      transport?: McpTransportConfig;
    }) => mcp.updateServer(id, updates),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["mcp", "servers"] });
    },
  });
}

export function useSetMcpServerEnabled() {
  const mcp = useMcpClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => mcp.setServerEnabled(id, enabled),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["mcp", "servers"] });
    },
  });
}

export function useRemoveMcpServer() {
  const mcp = useMcpClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => mcp.removeServer(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["mcp", "servers"] });
    },
  });
}

export function useInstallMcpServer() {
  const mcp = useMcpClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { mcpServerId: string; credentials?: Record<string, string> }) => mcp.installServer(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["mcp", "servers"] });
    },
  });
}

export function useDiscoverMcpTools(serverId: string | null) {
  const mcp = useMcpClient();
  return useQuery({
    queryKey: ["mcp", "server-tools", serverId],
    queryFn: () => mcp.discoverTools(serverId!),
    enabled: !!serverId,
    staleTime: 5 * 60 * 1000,
    retry: false,
  });
}

export function useMcpServerTools(serverId: string | null) {
  const mcp = useMcpClient();
  return useQuery({
    queryKey: ["mcp", "tools", serverId],
    queryFn: () => mcp.listServerTools(serverId!),
    enabled: !!serverId,
  });
}

export function useRefreshMcpServerTools() {
  const mcp = useMcpClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (serverId: string) => mcp.refreshServerTools(serverId),
    onSuccess: (_data, serverId) => {
      void queryClient.invalidateQueries({ queryKey: ["mcp", "tools", serverId] });
    },
  });
}

export function useUpdateMcpToolSettings() {
  const mcp = useMcpClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      serverId,
      settings,
    }: {
      serverId: string;
      settings: { toolName: string; permission: McpToolPermission }[];
    }) => mcp.updateToolSettings(serverId, settings),
    onSuccess: (_data, { serverId }) => {
      void queryClient.invalidateQueries({ queryKey: ["mcp", "tools", serverId] });
    },
  });
}

export function useSaveMcpCredential() {
  const mcp = useMcpClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { mcpServerId: string; credentials: Record<string, string> }) => mcp.saveCredential(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["mcp", "servers"] });
    },
  });
}

export function useDeleteMcpCredential() {
  const mcp = useMcpClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (mcpServerId: string) => mcp.deleteCredential(mcpServerId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["mcp", "servers"] });
    },
  });
}
