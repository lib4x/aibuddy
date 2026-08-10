import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ApiKeyInput } from "@aibuddy/common";

import { useApiKeyClient } from "../../context/service-context";

export function useApiKeyList() {
  const apiKey = useApiKeyClient();
  return useQuery({
    queryKey: ["apiKey", "list"],
    queryFn: () => apiKey.list(),
  });
}

export function useAddApiKey() {
  const apiKey = useApiKeyClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ApiKeyInput) => apiKey.add(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["apiKey", "list"] });
    },
  });
}

export function useUpdateApiKey() {
  const apiKey = useApiKeyClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ provider, data }: { provider: string; data: { enabled?: boolean; baseUrl?: string | null } }) =>
      apiKey.update(provider, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["apiKey", "list"] });
    },
  });
}

export function useRemoveApiKey() {
  const apiKey = useApiKeyClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) => apiKey.remove(provider),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["apiKey", "list"] });
    },
  });
}

export function useValidateApiKey() {
  const apiKey = useApiKeyClient();
  return useMutation({
    mutationFn: (input: ApiKeyInput) => apiKey.validate(input),
  });
}
