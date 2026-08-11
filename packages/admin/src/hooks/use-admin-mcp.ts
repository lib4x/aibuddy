import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

// ---------------------------------------------------------------------------
// MCP Servers (system)
// ---------------------------------------------------------------------------

export function useAdminSystemMcpServers() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "mcpServers"],
    queryFn: () => admin.listSystemMcpServers(),
  });
}

export function useAdminCreateSystemMcpServer() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => admin.createSystemMcpServer(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "mcpServers"] });
    },
  });
}

export function useAdminUpdateSystemMcpServer() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => admin.updateSystemMcpServer(id, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "mcpServers"] });
    },
  });
}
