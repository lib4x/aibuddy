import type {
  Candidate,
  CandidateListItem,
  Company,
  CompanyDetail,
  CompanyTalentFlow,
  JobPosting,
  Opportunity,
  ReviewQueueItem,
  SaveCompanyResearchInput,
  SaveDossierSectionInput,
  WorkbenchJobDetail,
} from "@aibuddy/common";

import type { RequestFn } from "../request";

export function createWorkbenchModule(request: RequestFn) {
  return {
    listCompanies: () => request<Company[]>("/api/workbench/companies"),

    getCompanyDetail: (id: string) => request<CompanyDetail>(`/api/workbench/companies/${id}`),

    openIntel: (id: string, seed?: string) =>
      request<{ taskId: string; created: boolean }>(`/api/workbench/companies/${id}/intel`, {
        method: "POST",
        body: JSON.stringify(seed ? { seed } : {}),
      }),

    listCompanyJobs: (id: string) => request<JobPosting[]>(`/api/workbench/companies/${id}/jobs`),

    getTalentFlow: (id: string) => request<CompanyTalentFlow>(`/api/workbench/companies/${id}/talent-flow`),

    getJobDetail: (id: string) => request<WorkbenchJobDetail>(`/api/workbench/jobs/${id}`),

    listTalents: () => request<CandidateListItem[]>("/api/workbench/talents"),

    getTalent: (id: string) => request<Candidate>(`/api/workbench/talents/${id}`),

    regeneratePortrait: (id: string) => request<Candidate>(`/api/workbench/talents/${id}/portrait`, { method: "POST" }),

    saveDossierSection: (id: string, input: SaveDossierSectionInput) =>
      request<Company>(`/api/workbench/companies/${id}/dossier`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),

    saveCompanyResearch: (id: string, input: SaveCompanyResearchInput) =>
      request<Company>(`/api/workbench/companies/${id}/research`, {
        method: "PATCH",
        body: JSON.stringify(input),
      }),

    listOpportunities: () => request<Opportunity[]>("/api/workbench/opportunities"),

    claimOpportunity: (id: string, ownerId: string) =>
      request<Opportunity>(`/api/workbench/opportunities/${id}/claim`, {
        method: "POST",
        body: JSON.stringify({ ownerId }),
      }),

    listReviewQueue: () => request<ReviewQueueItem[]>("/api/workbench/review-queue"),

    confirmCompany: (id: string) => request<Company>(`/api/workbench/companies/${id}/confirm`, { method: "POST" }),

    rejectCompany: (id: string) => request<void>(`/api/workbench/companies/${id}`, { method: "DELETE" }),
  };
}
