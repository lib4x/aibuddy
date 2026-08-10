import type { Preferences, UserProfile, UserSearchResult } from "@aibuddy/common";

export interface UserClient {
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

  /** 邀请候选人搜索 —— 至少 2 字符才返回结果；空查询返回 []。 */
  searchUsers(query: string): Promise<UserSearchResult[]>;

  /** 全局默认偏好（最新一条；null = 从未设置） */
  getPreferences(): Promise<Preferences | null>;

  /** 保存全局默认偏好（append-only，新增一条修订） */
  savePreferences(preferences: Preferences): Promise<void>;
}
