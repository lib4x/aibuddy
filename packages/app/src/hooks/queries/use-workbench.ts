import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useWorkbenchClient } from "../../context/service-context";

export function useCompanies() {
  const workbench = useWorkbenchClient();
  return useQuery({
    queryKey: ["workbench", "companies"],
    queryFn: () => workbench.listCompanies(),
  });
}

export function useCompanyDetail(id: string) {
  const workbench = useWorkbenchClient();
  return useQuery({
    queryKey: ["workbench", "company", id],
    queryFn: () => workbench.getCompanyDetail(id),
    enabled: Boolean(id),
    // While an enrichment pass is in flight (background task, no push channel),
    // poll so the header flips "富化中" → "已富化" without a manual refresh.
    refetchInterval: (query) => (query.state.data?.dossier?.status === "enriching" ? 6000 : false),
  });
}

export function useEnrichCompany() {
  const workbench = useWorkbenchClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => workbench.enrichCompany(id),
    onSuccess: (detail) => {
      // Server returns the 360 already flagged `enriching` — seed the cache so the
      // badge flips immediately, then let refetchInterval track the pass to completion.
      queryClient.setQueryData(["workbench", "company", detail.company.id], detail);
    },
  });
}

export function useDeepEnrichCompany() {
  const workbench = useWorkbenchClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => workbench.deepEnrichCompany(id),
    onSuccess: (detail) => {
      queryClient.setQueryData(["workbench", "company", detail.company.id], detail);
    },
  });
}

export function useOpportunities() {
  const workbench = useWorkbenchClient();
  return useQuery({
    queryKey: ["workbench", "opportunities"],
    queryFn: () => workbench.listOpportunities(),
  });
}

export function useClaimOpportunity() {
  const workbench = useWorkbenchClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ownerId }: { id: string; ownerId: string }) => workbench.claimOpportunity(id, ownerId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["workbench", "opportunities"] });
    },
  });
}

export function useReviewQueue() {
  const workbench = useWorkbenchClient();
  return useQuery({
    queryKey: ["workbench", "review-queue"],
    queryFn: () => workbench.listReviewQueue(),
  });
}

/** After confirm/reject the company set changes — refresh the queue, company list, and radar. */
function invalidateWorkbench(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.invalidateQueries({ queryKey: ["workbench", "review-queue"] });
  void queryClient.invalidateQueries({ queryKey: ["workbench", "companies"] });
  void queryClient.invalidateQueries({ queryKey: ["workbench", "opportunities"] });
}

export function useConfirmCompany() {
  const workbench = useWorkbenchClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => workbench.confirmCompany(id),
    onSuccess: () => invalidateWorkbench(queryClient),
  });
}

export function useRejectCompany() {
  const workbench = useWorkbenchClient();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => workbench.rejectCompany(id),
    onSuccess: () => invalidateWorkbench(queryClient),
  });
}
