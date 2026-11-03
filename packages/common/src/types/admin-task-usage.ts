export interface AdminTaskTokenDay {
  /** UTC calendar day of the recorded usage. */
  day: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AdminTaskModelUsage {
  /** Recorded model, rather than the task's current configuration. */
  model: string | null;
  totalTokens: number;
  taskCount: number;
}

export interface AdminTaskUsageOverview {
  days: number;
  byDay: AdminTaskTokenDay[];
  /** Top eight models by tokens in the same window. */
  byModel: AdminTaskModelUsage[];
}
