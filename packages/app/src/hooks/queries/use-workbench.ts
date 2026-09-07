import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { SaveCompanyResearchInput, SaveDossierSectionInput } from "@aibuddy/common";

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

/** Find-or-create the interactive company-intel coach task; returns { taskId, created } to dock in the copilot. */
export function useOpenIntel() {
  const workbench = useWorkbenchClient();
  return useMutation({ mutationFn: (vars: { id: string; seed?: string }) => workbench.openIntel(vars.id, vars.seed) });
}

export function useCompanyJobs(id: string) {
  const workbench = useWorkbenchClient();
  return useQuery({
    queryKey: ["workbench", "company", id, "jobs"],
    queryFn: () => workbench.listCompanyJobs(id),
    enabled: Boolean(id),
  });
}

export function useTalentFlow(id: string) {
  const workbench = useWorkbenchClient();
  return useQuery({
    queryKey: ["workbench", "company", id, "talent-flow"],
    queryFn: () => workbench.getTalentFlow(id),
    enabled: Boolean(id),
  });
}

export function useWorkbenchJobDetail(id: string) {
  const workbench = useWorkbenchClient();
  return useQuery({
    queryKey: ["workbench", "job", id],
    queryFn: () => workbench.getJobDetail(id),
    enabled: Boolean(id),
  });
}

export function useTalents() {
  const workbench = useWorkbenchClient();
  return useQuery({
    queryKey: ["workbench", "talents"],
    queryFn: () => workbench.listTalents(),
  });
}

export function useTalentDetail(id: string) {
  const workbench = useWorkbenchClient();
  return useQuery({
    queryKey: ["workbench", "talent", id],
    queryFn: () => workbench.getTalent(id),
    enabled: Boolean(id),
  });
}

export function useRegeneratePortrait() {
  const workbench = useWorkbenchClient();
  const queryClient = useQueryClient();
  return useMutation({
    // AI 人才画像 — generate + persist, then seed the detail cache with the fresh profile.
    mutationFn: (id: string) => workbench.regeneratePortrait(id),
    onSuccess: (candidate) => {
      queryClient.setQueryData(["workbench", "talent", candidate.id], candidate);
    },
  });
}

export function useSaveDossierSection(id: string) {
  const workbench = useWorkbenchClient();
  const queryClient = useQueryClient();
  return useMutation({
    // 人工补齐 — write a dossier section from a manual form, then refresh the 360.
    mutationFn: (input: SaveDossierSectionInput) => workbench.saveDossierSection(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["workbench", "company", id] });
    },
  });
}

export function useSaveCompanyResearch(id: string) {
  const workbench = useWorkbenchClient();
  const queryClient = useQueryClient();
  return useMutation({
    // 人工补齐 · insight/pitch — write 商机结论 + 开场白, then refresh the 360.
    mutationFn: (input: SaveCompanyResearchInput) => workbench.saveCompanyResearch(id, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["workbench", "company", id] });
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
