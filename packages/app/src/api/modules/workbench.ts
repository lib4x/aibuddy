import type { Company, CompanyDetail, Opportunity, ReviewQueueItem } from "@aibuddy/common";

import type { RequestFn } from "../request";

export function createWorkbenchModule(request: RequestFn) {
  return {
    listCompanies: () => request<Company[]>("/api/workbench/companies"),

    getCompanyDetail: (id: string) => request<CompanyDetail>(`/api/workbench/companies/${id}`),

    enrichCompany: (id: string) =>
      request<CompanyDetail>(`/api/workbench/companies/${id}/enrich`, { method: "POST" }),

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
