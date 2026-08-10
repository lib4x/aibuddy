import type { Preferences, UserProfile, UserSearchResult } from "@aibuddy/common";
import type { UserClient } from "@aibuddy/app";

export function createUserClient(): UserClient {
  return {
    async getProfile(): Promise<UserProfile> {
      return window.electron.invoke("user:getProfile");
    },

    async updateProfile(data: { name?: string; username?: string }): Promise<UserProfile> {
      return window.electron.invoke("user:updateProfile", data);
    },

    async updatePassword(data: { currentPassword: string; newPassword: string }): Promise<void> {
      return window.electron.invoke("user:updatePassword", data);
    },

    async updateAvatar(avatar: string): Promise<{ avatar: string }> {
      return window.electron.invoke("user:updateAvatar", avatar);
    },

    async searchUsers(_query: string): Promise<UserSearchResult[]> {
      // Desktop is single-user; no candidate pool to search.
      return [];
    },

    async uploadAvatar(file: File): Promise<{ avatar: string }> {
      // Desktop: convert File to data URL and store locally
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      return window.electron.invoke("user:updateAvatar", dataUrl);
    },

    // Global default preferences: web-only persistence for now. Desktop returns
    // null (system defaults) + no-op save until a SQLite handler lands.
    async getPreferences(): Promise<Preferences | null> {
      return null;
    },

    async savePreferences(): Promise<void> {
      // no-op
    },
  };
}
