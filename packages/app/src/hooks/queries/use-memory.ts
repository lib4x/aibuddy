import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useMemoryClient } from "../../context/service-context";

// A memory's body is stable within a session (edits happen via the agent, not this page),
// so cache it long enough that re-expanding — or expanding after a hover prefetch — renders
// from cache with no loading→content swap (the source of the expand flicker).
const DETAIL_STALE_TIME = 5 * 60_000;

export function useMemoryList() {
  const memory = useMemoryClient();
  return useQuery({
    queryKey: ["memory", "list"],
    queryFn: () => memory.list(),
  });
}

export function useMemoryDetail(filename: string | undefined) {
  const memory = useMemoryClient();
  return useQuery({
    queryKey: ["memory", "detail", filename],
    queryFn: () => memory.get(filename as string),
    enabled: Boolean(filename),
    staleTime: DETAIL_STALE_TIME,
  });
}

/** Warm a memory's body into the cache (on row hover) so the click-to-expand is instant. */
export function usePrefetchMemoryDetail() {
  const memory = useMemoryClient();
  const queryClient = useQueryClient();
  return (filename: string) =>
    void queryClient.prefetchQuery({
      queryKey: ["memory", "detail", filename],
      queryFn: () => memory.get(filename),
      staleTime: DETAIL_STALE_TIME,
    });
}

export function useDeleteMemory() {
  const memory = useMemoryClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (filename: string) => memory.remove(filename),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["memory"] });
    },
  });
}

export function useClearMemories() {
  const memory = useMemoryClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => memory.clear(),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["memory"] });
    },
  });
}
