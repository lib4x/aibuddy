import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useAdminClient } from "@aibuddy/web-admin/context/admin-clients";

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export function useAdminModels() {
  const admin = useAdminClient();
  return useQuery({
    queryKey: ["admin", "models"],
    queryFn: () => admin.listModels(),
  });
}

export function useAdminCreateModel() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: Record<string, unknown>) => admin.createModel(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "models"] });
      void queryClient.invalidateQueries({ queryKey: ["model", "list"] });
    },
  });
}

export function useAdminUpdateModel() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => admin.updateModel(id, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "models"] });
      void queryClient.invalidateQueries({ queryKey: ["model", "list"] });
    },
  });
}

export function useAdminDeleteModel() {
  const admin = useAdminClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => admin.deleteModel(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "models"] });
      void queryClient.invalidateQueries({ queryKey: ["model", "list"] });
    },
  });
}

export function useAdminLookupModel() {
  const admin = useAdminClient();
  return useMutation({
    mutationFn: (openRouterId: string) => admin.lookupModel(openRouterId),
  });
}
