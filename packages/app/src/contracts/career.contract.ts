import type { Candidate, ExtractCandidateInput, JobDetail, JobListItem, JobMatch } from "@aibuddy/common";

/**
 * Career (job-seeker) surface — the dual of the workbench BD radar. The subject is
 * the logged-in user: `getMyCandidate` resolves their own résumé (the anchor), and
 * a job detail carries THEIR match. Jobs are the shared `JobPosting` spine; the
 * match/plan/interview analysis is produced by a background agent pass (poll until
 * `match.status !== "matching"`).
 */
export interface CareerClient {
  /** The logged-in user's own résumé, or null if they haven't built one yet. */
  getMyCandidate(): Promise<Candidate | null>;
  /** Create or replace the user's own résumé from a structured profile. */
  saveMyCandidate(input: ExtractCandidateInput): Promise<Candidate>;
  /** All browsable jobs, each with a light company summary for the list card. */
  listJobs(): Promise<JobListItem[]>;
  /** The viewer's match analyses across jobs — used to badge & rank the job list. Empty if no résumé. */
  listMyMatches(): Promise<JobMatch[]>;
  /** A posting + the viewer's match (null before analysis). */
  getJobDetail(id: string): Promise<JobDetail>;
  /** Kick off the match analysis for the viewer's résumé; returns the detail with the match flagged `matching`. Idempotent while a pass is in flight. */
  analyzeMatch(id: string): Promise<JobDetail>;
}
