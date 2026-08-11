import {
  compilePreferencesInstructions,
  DEFAULT_PREFERENCES,
  mergePreferences,
  type Preferences,
} from "@aibuddy/common";

import type { PreferenceRepository } from "../repositories/preference-repository";

/**
 * Preference service — semantic scoping over the polymorphic append-only log.
 * Saving appends a revision; reading returns the latest per source. Merge +
 * instruction compilation live in @aibuddy/common (`mergePreferences` /
 * `compilePreferencesInstructions`) and are applied by the prompt-build call site.
 *
 * Adding a new scope (e.g. task) = one wrapper here; the repo/table are generic.
 */
export interface PreferenceService {
  findGlobalDefault(userId: string): Promise<Preferences | null>;
  findConversationOverride(conversationId: string): Promise<Preferences | null>;
  saveGlobalDefault(userId: string, preferences: Preferences): Promise<void>;
  saveConversationOverride(userId: string, conversationId: string, preferences: Preferences): Promise<void>;
  /** Resolve the effective preference instructions for a prompt build; "" when nothing is set. */
  buildInstructions(scope: {
    userId: string;
    conversationId?: string;
    inheritGlobalDefault?: boolean;
  }): Promise<string>;
}

export function createPreferenceService(repo: PreferenceRepository): PreferenceService {
  return {
    findGlobalDefault(userId: string): Promise<Preferences | null> {
      return repo.findLatest({ type: "user", id: userId });
    },
    findConversationOverride(conversationId: string): Promise<Preferences | null> {
      return repo.findLatest({ type: "conversation", id: conversationId });
    },
    saveGlobalDefault(userId: string, preferences: Preferences): Promise<void> {
      return repo.insert({ userId, source: { type: "user", id: userId }, preferences });
    },
    saveConversationOverride(userId: string, conversationId: string, preferences: Preferences): Promise<void> {
      return repo.insert({ userId, source: { type: "conversation", id: conversationId }, preferences });
    },

    /**
     * Resolve the effective preference instructions for a prompt build: global
     * default as base, optional conversation override on top. Returns "" when
     * nothing has been set (so we never inject default directives the operator
     * didn't choose, and callers can `filter(Boolean)`). Shared by chat + task.
     *
     * `inheritGlobalDefault` (default true) gates the personal-global base. In a
     * shared conversation (channel) it must be `false`: inheriting the triggering
     * member's personal preferences would make the agent behave differently per
     * sender in the same room. There, the conversation override IS the contract —
     * merged over neutral defaults, applied to everyone consistently.
     */
    async buildInstructions(scope: {
      userId: string;
      conversationId?: string;
      inheritGlobalDefault?: boolean;
    }): Promise<string> {
      const globalDefault =
        (scope.inheritGlobalDefault ?? true) ? await repo.findLatest({ type: "user", id: scope.userId }) : null;
      const override = scope.conversationId
        ? await repo.findLatest({ type: "conversation", id: scope.conversationId })
        : null;
      if (!globalDefault && !override) return "";
      return compilePreferencesInstructions(mergePreferences(globalDefault ?? DEFAULT_PREFERENCES, override));
    },
  };
}
