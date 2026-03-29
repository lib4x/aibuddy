export interface AdminUserItem {
  id: string;
  email: string;
  username: string | null;
  name: string | null;
  avatar: string | null;
  isVerified: boolean;
  roles: string[];
  tier: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminInvitationCode {
  id: string;
  code: string;
  type: string;
  maxUses: number;
  currentUses: number;
  expiresAt: string | null;
  isActive: boolean;
  note: string | null;
  createdAt: string;
  usageCount: number;
}

export interface AdminService {
  // Users
  listUsers(params?: {
    page?: number;
    pageSize?: number;
    search?: string;
    sortBy?: string;
    sortOrder?: string;
  }): Promise<PaginatedResult<AdminUserItem>>;
  updateUser(id: string, data: { name?: string; isVerified?: boolean; roles?: string[]; tier?: string }): Promise<void>;

  // Models
  listModels(): Promise<unknown[]>;
  createModel(data: Record<string, unknown>): Promise<{ id: string; slug: string; name: string }>;
  updateModel(id: string, data: Record<string, unknown>): Promise<{ id: string; slug: string; name: string }>;
  deleteModel(id: string): Promise<void>;
  lookupModel(openRouterId: string): Promise<Record<string, unknown>>;

  // Tier Configs
  listTierConfigs(): Promise<unknown[]>;
  updateTierConfig(tier: string, data: Record<string, unknown>): Promise<void>;

  // Invitation Codes
  listInvitationCodes(): Promise<AdminInvitationCode[]>;
  createInvitationCodes(data: {
    count: number;
    type?: string;
    maxUses?: number;
    expiresAt?: string;
    note?: string;
  }): Promise<unknown[]>;
  updateInvitationCode(id: string, data: { isActive?: boolean; note?: string }): Promise<void>;

  // Credits
  adjustCredits(data: { userId: string; amount: number; description: string }): Promise<{ credits: number }>;

  // Subscriptions
  setSubscription(data: { userId: string; tier: string; source?: string; expiresAt?: string }): Promise<void>;

  // MCP Servers (system)
  listSystemMcpServers(): Promise<unknown[]>;
  createSystemMcpServer(data: Record<string, unknown>): Promise<{ id: string; name: string }>;
  updateSystemMcpServer(id: string, data: Record<string, unknown>): Promise<void>;
}
