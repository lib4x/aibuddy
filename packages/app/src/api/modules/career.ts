import type { Candidate, ExtractCandidateInput, JobDetail, JobListItem, JobMatch } from "@aibuddy/common";

import type { RequestFn } from "../request";

export function createCareerModule(request: RequestFn) {
  return {
    getMyCandidate: () => request<Candidate | null>("/api/career/candidate"),

    saveMyCandidate: (input: ExtractCandidateInput) =>
      request<Candidate>("/api/career/candidate", { method: "PUT", body: JSON.stringify(input) }),

    listJobs: () => request<JobListItem[]>("/api/career/jobs"),

    listMyMatches: () => request<JobMatch[]>("/api/career/matches"),

    getJobDetail: (id: string) => request<JobDetail>(`/api/career/jobs/${id}`),

    analyzeMatch: (id: string) => request<JobDetail>(`/api/career/jobs/${id}/match`, { method: "POST" }),

    openCoach: (id: string) =>
      request<{ taskId: string; created: boolean }>(`/api/career/jobs/${id}/coach`, { method: "POST" }),
  };
}
