export interface ApiKeyInfo {
  id: string;
  provider: string;
  /** 脱敏后的 key（仅显示末 4 位） */
  maskedKey: string;
  baseUrl?: string;
  enabled: boolean;
  createdAt: number;
}

export interface ApiKeyInput {
  provider: string;
  apiKey: string;
  baseUrl?: string;
}

/**
 * 用户 API Key（客户端安全类型，apiKey 已脱敏）
 */
export interface UserApiKey {
  id: string;
  provider: string;
  maskedKey: string;
  baseUrl: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}
