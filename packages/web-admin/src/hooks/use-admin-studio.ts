import { useMutation } from "@tanstack/react-query";

import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

export function useCreateStudioPreview() {
  const admin = useAdminClient();
  return useMutation({
    mutationFn: (agentId: string) => admin.createStudioPreview(agentId),
  });
}
