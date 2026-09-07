import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { UpdateAppSettingsInput } from "@aibuddy/common";
import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

// ---------------------------------------------------------------------------
// Global app settings
// ---------------------------------------------------------------------------

export function useAdminSettings() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "settings"],
    queryFn: () => admin.getSettings(),
  });
}

export function useUpdateAdminSettings() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateAppSettingsInput) => admin.updateSettings(data),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["admin", "settings"] }),
  });
}
