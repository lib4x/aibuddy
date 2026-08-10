import type { Preferences, UserProfile, UserSearchResult } from "@aibuddy/common";

import type { RequestFn } from "../request";

export function createUserModule(request: RequestFn) {
  return {
    getProfile: () => request<UserProfile>("/api/users/me"),

    updateProfile: (data: { name?: string; username?: string }) =>
      request<UserProfile>("/api/users/me/profile", {
        method: "PATCH",
        body: JSON.stringify(data),
      }),

    updatePassword: (data: { currentPassword: string; newPassword: string }) =>
      request<void>("/api/users/me/password", {
        method: "PATCH",
        body: JSON.stringify(data),
      }),

    updateAvatar: (avatar: string) =>
      request<{ avatar: string }>("/api/users/me/avatar", {
        method: "PATCH",
        body: JSON.stringify({ avatar }),
      }),

    searchUsers: (query: string) => request<UserSearchResult[]>(`/api/users/search?q=${encodeURIComponent(query)}`),

    uploadAvatar: async (file: File) => {
      const form = new FormData();
      form.append("file", file);
      const { url } = await request<{ id: string; url: string; filename: string }>("/api/upload", {
        method: "POST",
        body: form,
      });
      return request<{ avatar: string }>("/api/users/me/avatar", {
        method: "PATCH",
        body: JSON.stringify({ avatar: url }),
      });
    },

    getPreferences: () => request<Preferences | null>("/api/users/me/preferences"),

    savePreferences: (preferences: Preferences) =>
      request<void>("/api/users/me/preferences", {
        method: "PUT",
        body: JSON.stringify(preferences),
      }),
  };
}
