/** One day's model-usage total (date = `YYYY-MM-DD` in the requested timezone). */
export interface UsageDailyBucket {
  date: string;
  tokens: number;
}

/**
 * A user's model-usage summary over a window — powers the profile Token-activity
 * views (heatmap + stats). Derived from the `model_usage` metering table.
 */
export interface UsageSummary {
  totalTokens: number;
  peakDayTokens: number;
  /** Consecutive days with activity ending today. */
  currentStreak: number;
  longestStreak: number;
  /** One entry per day in the window, ascending, gaps filled with 0. */
  daily: UsageDailyBucket[];
}
