import type {
  ArtifactContent,
  CreateTaskData,
  CreateTaskInput,
  MessageData,
  MessageFeedback,
  TaskCreditSummary,
  TaskDetail,
  TaskListPage,
  TaskListQuery,
  TaskOverview,
  TaskRatingInput,
  TaskStreamStatus,
  UpdateTaskInput,
} from "@aibuddy/common";

export interface TaskMessagesResult {
  messages: MessageData[];
  streamStatus: TaskStreamStatus;
}

export interface TaskClient {
  getOverview?(id: string): Promise<TaskOverview>;
  setRating?(id: string, input: TaskRatingInput): Promise<void>;
  clearRating?(id: string): Promise<void>;
  /** Optional for hosts without platform billing. */
  getCredits?(id: string): Promise<TaskCreditSummary>;
  list(options?: TaskListQuery): Promise<TaskListPage>;
  get(id: string): Promise<TaskDetail>;
  create(data: CreateTaskInput): Promise<CreateTaskData>;
  update(id: string, data: UpdateTaskInput): Promise<TaskDetail>;
  remove(id: string): Promise<void>;
  getMessages(id: string, options?: { limit?: number; afterSequence?: number }): Promise<TaskMessagesResult>;
  /** Set or clear (`null`) the 👍/👎 rating on an assistant message. */
  setMessageFeedback(id: string, messageId: string, feedback: MessageFeedback | null): Promise<void>;
  abort(id: string): Promise<void>;
  stream(id: string, content: string): Promise<{ status: string; sequenceNumber: number }>;
  /** Read a `complete` deliverable's text content for panel preview (md / txt / code).
   *  Binary artifacts are not readable here — download them instead. */
  readArtifact(id: string, path: string): Promise<ArtifactContent>;
}
