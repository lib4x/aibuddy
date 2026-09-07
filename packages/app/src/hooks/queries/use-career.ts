import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ExtractCandidateInput } from "@aibuddy/common";

import { useCareerClient } from "../../context/service-context";

export function useMyCandidate() {
  const career = useCareerClient();
  return useQuery({
    queryKey: ["career", "candidate"],
    queryFn: () => career.getMyCandidate(),
  });
}

export function useSaveMyCandidate() {
  const career = useCareerClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ExtractCandidateInput) => career.saveMyCandidate(input),
    onSuccess: (candidate) => {
      queryClient.setQueryData(["career", "candidate"], candidate);
    },
  });
}

export function useJobs() {
  const career = useCareerClient();
  return useQuery({
    queryKey: ["career", "jobs"],
    queryFn: () => career.listJobs(),
  });
}

export function useMyMatches() {
  const career = useCareerClient();
  return useQuery({
    queryKey: ["career", "matches"],
    queryFn: () => career.listMyMatches(),
  });
}

export function useJobDetail(id: string) {
  const career = useCareerClient();
  return useQuery({
    queryKey: ["career", "job", id],
    queryFn: () => career.getJobDetail(id),
    enabled: Boolean(id),
    // While the match analysis is in flight (background task, no push channel),
    // poll so the detail flips "分析中" → results without a manual refresh.
    refetchInterval: (query) => (query.state.data?.match?.status === "matching" ? 6000 : false),
  });
}

export function useOpenCoach() {
  const career = useCareerClient();
  return useMutation({ mutationFn: (id: string) => career.openCoach(id) });
}

export function useAnalyzeMatch() {
  const career = useCareerClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => career.analyzeMatch(id),
    onSuccess: (detail) => {
      // Server returns the detail with the match already flagged `matching` — seed the
      // cache so the UI flips immediately, then let refetchInterval track completion.
      queryClient.setQueryData(["career", "job", detail.job.id], detail);
      // The job list badges/ranks by match — refresh it when a new analysis lands.
      void queryClient.invalidateQueries({ queryKey: ["career", "matches"] });
    },
  });
}
