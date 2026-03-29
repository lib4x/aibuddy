import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useProjectService } from "../../context/service-context";

export function useProjectList() {
  const project = useProjectService();
  return useQuery({
    queryKey: ["project", "list"],
    queryFn: () => project.list(),
  });
}

export function useProject(id: string) {
  const project = useProjectService();
  return useQuery({
    queryKey: ["project", "detail", id],
    queryFn: () => project.get(id),
    enabled: !!id,
  });
}

export function useCreateProject() {
  const project = useProjectService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { name: string; description?: string; color?: string; icon?: string }) => project.create(data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["project", "list"] });
    },
  });
}

export function useUpdateProject() {
  const project = useProjectService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      data,
    }: {
      id: string;
      data: {
        name?: string;
        description?: string | null;
        color?: string | null;
        icon?: string | null;
        isArchived?: boolean;
      };
    }) => project.update(id, data),
    onSuccess: (_, { id }) => {
      void queryClient.invalidateQueries({ queryKey: ["project", "list"] });
      void queryClient.invalidateQueries({ queryKey: ["project", "detail", id] });
    },
  });
}

export function useRemoveProject() {
  const project = useProjectService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => project.remove(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["project", "list"] });
    },
  });
}
