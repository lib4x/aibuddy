import type { Preferences, PreferenceSource } from "@aibuddy/common";

/**
 * Append-only preference log, keyed by a polymorphic `PreferenceSource`
 * (`{ type, id }`). `insert` adds a revision; `findLatest` returns the most
 * recent revision for a source. Semantic scoping (global / conversation / task)
 * is the service's job — this stays generic so new sources need no new methods.
 */
export interface PreferenceRepository {
  /** Latest revision for a source, or null if none exists. */
  findLatest(source: PreferenceSource): Promise<Preferences | null>;
  /** Append a new revision. `userId` is the author (audit). */
  insert(input: { userId: string; source: PreferenceSource; preferences: Preferences }): Promise<void>;
}
