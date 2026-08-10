import type { ApiKeyInfo, ApiKeyInput } from "@aibuddy/common";

export interface ApiKeyClient {
  /** 列出当前用户的 API Keys（脱敏） */
  list(): Promise<ApiKeyInfo[]>;

  /** 添加或更新 API Key */
  add(input: ApiKeyInput): Promise<ApiKeyInfo>;

  /** 更新 API Key（启用/禁用、baseUrl） */
  update(provider: string, data: { enabled?: boolean; baseUrl?: string | null }): Promise<ApiKeyInfo>;

  /** 删除 API Key */
  remove(provider: string): Promise<void>;

  /** 验证 API Key 有效性（不保存） */
  validate(input: ApiKeyInput): Promise<{ valid: boolean; error?: string }>;
}
