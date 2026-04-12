import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useModelService } from "../../context/service-context";
import type { CreateUserModelInput, ModelLookupResult, UpdateUserModelInput } from "../../contracts/model.contract";

export function useModelList() {
  const model = useModelService();
  return useQuery({
    queryKey: ["model", "list"],
    queryFn: () => model.list(),
    staleTime: 1000 * 60 * 10,
  });
}

export function useModel(slug: string) {
  const model = useModelService();
  return useQuery({
    queryKey: ["model", "detail", slug],
    queryFn: () => model.get(slug),
    enabled: !!slug,
    staleTime: 1000 * 60 * 10,
  });
}

export function useUserModelList() {
  const model = useModelService();
  return useQuery({
    queryKey: ["model", "user"],
    queryFn: () => model.listUserModels(),
  });
}

export function useAddUserModel() {
  const model = useModelService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateUserModelInput) => model.addUserModel(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["model", "user"] });
    },
  });
}

export function useUpdateUserModel() {
  const model = useModelService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: UpdateUserModelInput }) => model.updateUserModel(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["model", "user"] });
    },
  });
}

export function useRemoveUserModel() {
  const model = useModelService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => model.removeUserModel(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["model", "user"] });
    },
  });
}

export function useLookupModel() {
  const model = useModelService();
  return useMutation({
    mutationFn: (modelId: string): Promise<ModelLookupResult> => {
      if (!model.lookupModel) throw new Error("Model lookup is not available on this platform");
      return model.lookupModel(modelId);
    },
  });
}
