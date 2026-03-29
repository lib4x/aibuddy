import type { UserProfile } from "@zapvol/common";
import type { UserService } from "@zapvol/app";

export function createDesktopUserService(): UserService {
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
  };
}
