import type { UserProfile } from "@zapvol/common";

export interface UserService {
  /** 获取当前用户资料 */
  getProfile(): Promise<UserProfile>;

  /** 更新个人资料 */
  updateProfile(data: { name?: string; username?: string }): Promise<UserProfile>;

  /** 修改密码 */
  updatePassword(data: { currentPassword: string; newPassword: string }): Promise<void>;

  /** 更新头像 */
  updateAvatar(avatar: string): Promise<{ avatar: string }>;

  /** 上传并更新头像 */
  uploadAvatar(file: File): Promise<{ avatar: string }>;
}
