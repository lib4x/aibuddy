import type { Candidate, ExtractCandidateInput, JobDetail, JobListItem, JobMatch } from "@aibuddy/common";

/**
 * Career (job-seeker) surface — the dual of the workbench BD radar. The subject is
 * the logged-in user: `getMyCandidate` resolves their own resume (the anchor), and
 * a job detail carries THEIR match. Jobs are the shared `JobPosting` spine; the
 * match/plan/interview analysis is produced by a background agent pass (poll until
 * `match.status !== "matching"`).
 */
export interface CareerClient {
  /** The logged-in user's own resume, or null if they haven't built one yet. */
  getMyCandidate(): Promise<Candidate | null>;
  /** Create or replace the user's own resume from a structured profile. */
  saveMyCandidate(input: ExtractCandidateInput): Promise<Candidate>;
  /** All browsable jobs, each with a light company summary for the list card. */
  listJobs(): Promise<JobListItem[]>;
  /** The viewer's match analyses across jobs — used to badge & rank the job list. Empty if no resume. */
  listMyMatches(): Promise<JobMatch[]>;
  /** A posting + the viewer's match (null before analysis). */
  getJobDetail(id: string): Promise<JobDetail>;
  /** Kick off the match analysis for the viewer's resume; returns the detail with the match flagged `matching`. Idempotent while a pass is in flight. */
  analyzeMatch(id: string): Promise<JobDetail>;
  /** Find-or-create the interactive job-coach task for this job; returns its task id + `created`
   * (false = reopen/resume). `created` lets the client auto-start only a fresh kickoff. Throws if no resume. */
  openCoach(id: string): Promise<{ taskId: string; created: boolean }>;
}
