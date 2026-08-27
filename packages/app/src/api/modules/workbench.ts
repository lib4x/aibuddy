import type {
  Candidate,
  CandidateListItem,
  Company,
  CompanyDetail,
  CompanyTalentFlow,
  DossierSectionDraft,
  EnrichFocusInput,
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

    listCompanyJobs: (id: string) => request<JobPosting[]>(`/api/workbench/companies/${id}/jobs`),

    getTalentFlow: (id: string) => request<CompanyTalentFlow>(`/api/workbench/companies/${id}/talent-flow`),

    getJobDetail: (id: string) => request<WorkbenchJobDetail>(`/api/workbench/jobs/${id}`),

    listTalents: () => request<CandidateListItem[]>("/api/workbench/talents"),

    getTalent: (id: string) => request<Candidate>(`/api/workbench/talents/${id}`),

    regeneratePortrait: (id: string) =>
      request<Candidate>(`/api/workbench/talents/${id}/portrait`, { method: "POST" }),

    enrichCompany: (id: string, focus?: EnrichFocusInput) =>
      request<CompanyDetail>(`/api/workbench/companies/${id}/enrich`, {
        method: "POST",
        body: JSON.stringify(focus ?? {}),
      }),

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

    draftDossierSection: (id: string, focus: EnrichFocusInput) =>
      request<DossierSectionDraft>(`/api/workbench/companies/${id}/dossier/draft`, {
        method: "POST",
        body: JSON.stringify(focus),
      }),

    deepEnrichCompany: (id: string) =>
      request<CompanyDetail>(`/api/workbench/companies/${id}/deep-enrich`, { method: "POST" }),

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
