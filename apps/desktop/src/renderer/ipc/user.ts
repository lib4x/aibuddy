import type { Preferences, UserSearchResult } from "@aibuddy/common";
import type { UserClient } from "@aibuddy/app";

/**
 * Desktop user client — delegates to the loopback HTTP module (`api.user`) for
 * the methods whose shared `/api/users/*` route is mounted and behaves
 * identically over SQLite (profile + avatar read/write). Only the genuinely
 * desktop-specific behaviors stay local:
 *
 * - `updatePassword` — the local user has no password; no-op (the HTTP route
 *   would run real password-change logic against a user that has no hash).
 * - `searchUsers` — single-user install, no candidate pool → `[]`.
 * - `uploadAvatar` — store the image inline as a data URL; desktop's loopback
 *   does NOT mount `/api/upload`, so we reuse the (now HTTP) `updateAvatar`.
 * - `get/savePreferences` — not persisted on desktop yet (no `preferenceService`
 *   injected) → `null` / no-op until a SQLite preference store lands.
 */
export function createUserClient(api: UserClient): UserClient {
  return {
    getProfile: api.getProfile,
    updateProfile: api.updateProfile,
    updateAvatar: api.updateAvatar,

    async updatePassword(): Promise<void> {
      // Desktop local user has no password.
    },

    async searchUsers(): Promise<UserSearchResult[]> {
      // Desktop is single-user; no candidate pool to search.
      return [];
    },

    async uploadAvatar(file: File): Promise<{ avatar: string }> {
      // Convert File to a data URL and store it via the HTTP avatar endpoint —
      // no object storage / `/api/upload` on desktop.
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      return api.updateAvatar(dataUrl);
    },

    // Global default preferences: web-only persistence for now. Desktop returns
    // null (system defaults) + no-op save until a SQLite preference store lands.
    async getPreferences(): Promise<Preferences | null> {
      return null;
    },

    async savePreferences(): Promise<void> {
      // no-op
    },
  };
}
