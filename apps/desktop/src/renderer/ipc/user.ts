import type { UserProfile } from "@zapvol/common";
import type { UserService } from "@zapvol/app";

export function createUserService(): UserService {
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
  };
}
