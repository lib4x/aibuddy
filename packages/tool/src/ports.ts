/**
 * Tool-owned capability ports (dependency inversion).
 *
 * The agent tools need capabilities that are *implemented* by the orchestration
 * layer (`services/*`), but a tool must never import a concrete service — that
 * points the arrow upward and forms a `tools ⇄ services` cycle. Instead each
 * tool declares here the *narrow slice* it actually calls, and the concrete
 * service (which has more methods) satisfies the port structurally when it is
 * injected via `ToolBuildDeps`. The direction is now one-way: `services → tools`.
 *
 * Interface segregation: these ports list only the methods the tools use, not
 * the full service surface. Data-shape contracts that aren't already in
 * `@aibuddy/common` live here too (they are part of the tool's contract), and
 * the services import them back — again `services → tools`.
 */

import type {
  AdvanceInterviewSessionInput,
  Candidate,
  Company,
  CompanyDetail,
  FindCompanyQuery,
  FinishInterviewSessionInput,
  InterviewSession,
  InterviewSessionReport,
  JobDetail,
  JobMatch,
  JobPosting,
  KnowledgeDocInfo,
  Opportunity,
  RecordSignalInput,
  SaveCompanyResearchInput,
  SaveDossierSectionInput,
  SaveJobMatchInput,
  Signal,
  StartInterviewSessionInput,
  UpsertCompanyInput,
} from "@aibuddy/common";
import type { ReadDocOutput, ReadSectionOutput, SearchDocsOutput } from "@aibuddy/common/tools/knowledge.tool";
import type { ISandbox } from "@aibuddy/sandbox";

// ── Knowledge (read-only navigation used by knowledge.tool) ──
export interface KnowledgeAccess {
  listForAgent(userId: string, allowedIds?: readonly string[]): Promise<KnowledgeDocInfo[]>;
  readDoc(userId: string, title: string, allowedIds?: readonly string[]): Promise<ReadDocOutput>;
  search(userId: string, query: string, document?: string, allowedIds?: readonly string[]): Promise<SearchDocsOutput>;
  readSection(
    userId: string,
    document: string,
    section: string,
    cursor?: number,
    allowedIds?: readonly string[],
  ): Promise<ReadSectionOutput>;
}

// ── Workbench (company/signal ops used by workbench.tool) ──
export interface RecordSignalResult {
  signal: Signal;
  opportunity: Opportunity | null;
  deduped: boolean;
}

export interface WorkbenchAccess {
  getCompanyDetail(companyId: string): Promise<CompanyDetail>;
  findCompanyCandidates(query: FindCompanyQuery): Promise<Company[]>;
  upsertCompany(input: UpsertCompanyInput): Promise<Company>;
  recordSignal(input: RecordSignalInput): Promise<RecordSignalResult>;
  saveCompanyResearch(input: SaveCompanyResearchInput): Promise<Company>;
  saveDossierSection(input: SaveDossierSectionInput): Promise<Company>;
}

// ── Matching (candidate ↔ job ops used by matching.tool + career-coach.tool) ──

/** Career job-coach fields merged onto a JobMatch as the coaching conversation progresses. */
export type JobMatchCoachPatch = Partial<
  Pick<
    JobMatch,
    "coachTaskId" | "coachPhase" | "resumeSuggestions" | "interview" | "interviewSession" | "interviewSessionReport"
  >
>;

export interface ApplyResumeSuggestionResult {
  suggestionId: string;
  before: string;
  after: string;
  location: string;
}

export interface MatchingAccess {
  getCandidate(candidateId: string): Promise<Candidate>;
  getJobDetail(jobId: string, viewerCandidateId?: string): Promise<JobDetail>;
  /** A company's real open job postings — read by the intel coach to derive salary bands. */
  listJobsByCompany(companyId: string): Promise<JobPosting[]>;
  saveJobMatch(input: SaveJobMatchInput): Promise<JobMatch>;
  getMatch(candidateId: string, jobId: string): Promise<JobMatch | null>;
  applyResumeSuggestions(
    candidateId: string,
    jobId: string,
    suggestionIds: string[],
  ): Promise<ApplyResumeSuggestionResult[]>;
  revertResumeSuggestion(
    candidateId: string,
    jobId: string,
    suggestionId: string,
  ): Promise<ApplyResumeSuggestionResult>;
  startInterviewSession(
    candidateId: string,
    jobId: string,
    input: StartInterviewSessionInput,
  ): Promise<InterviewSession>;
  advanceInterviewSession(
    candidateId: string,
    jobId: string,
    input: AdvanceInterviewSessionInput,
  ): Promise<InterviewSession>;
  finishInterviewSession(
    candidateId: string,
    jobId: string,
    input: FinishInterviewSessionInput,
  ): Promise<InterviewSessionReport>;
  /** Merge career job-coach fields (phase / resume suggestions / interview / report / taskId) onto the match. */
  patchCoach(candidateId: string, jobId: string, patch: JobMatchCoachPatch): Promise<JobMatch>;
}

// ── Delivery (persist a `complete` call, used by complete.tool) ──
export interface RecordDeliveryArtifactInput {
  path: string;
  size: number;
  fsType: "file" | "directory" | "symlink";
}

export interface RecordDeliveryInput {
  hostId: string;
  userId: string;
  summary: string;
  artifacts: RecordDeliveryArtifactInput[];
  /** The live sandbox the files were delivered from — read once to copy bytes out. */
  sandbox: ISandbox;
  signal?: AbortSignal;
}

export interface DeliverySink {
  recordDelivery(input: RecordDeliveryInput): Promise<void>;
}
