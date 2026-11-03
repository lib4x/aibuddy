// Legacy catalog types — inlined here because the new rbac.ts only exports SPEC entities.
export type PermissionCategory = "access" | "ai" | "ops" | "content";
export interface Permission {
  id: string;
  groupId: string;
  key: string;
  name: string;
  description: string | null;
  sort: number;
}
export interface PermissionGroup {
  id: string;
  name: string;
  route: string;
  category: PermissionCategory;
  description: string | null;
  warn: string | null;
  sort: number;
}
export interface PermissionGroupWithPermissions extends PermissionGroup {
  permissions: Permission[];
}

/** System-owned capabilities; edits require a corresponding server guard. */
export const ADMIN_PERMISSION_CATALOG: PermissionGroupWithPermissions[] = [
  {
    id: "users",
    name: "用户管理",
    category: "access",
    route: "/admin/users",
    description: null,
    warn: null,
    sort: 0,
    permissions: [
      {
        id: "users:read",
        groupId: "users",
        key: "users:read",
        name: "查看用户",
        description: "查看用户列表和基础资料，不包含登录会话、额度流水或活动记录。",
        sort: 0,
      },
      {
        id: "users:update",
        groupId: "users",
        key: "users:update",
        name: "编辑用户资料",
        description: "修改用户基础资料，同时需要查看用户权限。",
        sort: 1,
      },
      {
        id: "users:sessions:read",
        groupId: "users",
        key: "users:sessions:read",
        name: "查看登录会话",
        description: "查看用户登录会话，用于账号支持与安全排查。",
        sort: 2,
      },
      {
        id: "users:sessions:revoke",
        groupId: "users",
        key: "users:sessions:revoke",
        name: "撤销登录会话",
        description: "撤销指定登录会话，对应设备需要重新登录。",
        sort: 3,
      },
      {
        id: "users:roles:assign",
        groupId: "users",
        key: "users:roles:assign",
        name: "分配用户角色",
        description: "为用户分配已存在的角色，管理员身份仍受额外保护。",
        sort: 4,
      },
      {
        id: "users:credits:read",
        groupId: "users",
        key: "users:credits:read",
        name: "查看用户额度与流水",
        description: "查看用户额度与变动流水，不授予调整额度的能力。",
        sort: 5,
      },
      {
        id: "users:activity:read",
        groupId: "users",
        key: "users:activity:read",
        name: "查看用户活动",
        description: "查看用户活动记录，需要同时拥有查看用户权限。",
        sort: 6,
      },
      {
        id: "users:write",
        groupId: "users",
        key: "users:write",
        name: "编辑资料与撤销会话",
        description: "兼容已有授权，包含编辑资料与撤销会话的依赖能力。",
        sort: 7,
      },
    ],
  },
  {
    id: "rbac",
    name: "角色与权限",
    category: "access",
    route: "/admin/access",
    description: null,
    warn: "可分配后台权限，请谨慎授权",
    sort: 1,
    permissions: [
      {
        id: "rbac:read",
        groupId: "rbac",
        key: "rbac:read",
        name: "查看角色与权限",
        description: "查看组织、角色、规则、权限目录、变更与审计。",
        sort: 0,
      },
      {
        id: "rbac:manage",
        groupId: "rbac",
        key: "rbac:manage",
        name: "管理角色与分配权限",
        description: "维护组织和规则，配置角色授权，提交或审核权限变更。",
        sort: 1,
      },
      {
        id: "rbac:options:read",
        groupId: "rbac",
        key: "rbac:options:read",
        name: "读取可分配角色",
        description: "读取可分配的角色选项，不授予权限中心管理能力。",
        sort: 2,
      },
    ],
  },
  {
    id: "models",
    name: "模型",
    category: "ai",
    route: "/admin/models",
    description: null,
    warn: null,
    sort: 2,
    permissions: [
      {
        id: "models:manage",
        groupId: "models",
        key: "models:manage",
        name: "管理模型",
        description: "维护系统模型配置及可用性。",
        sort: 0,
      },
    ],
  },
  {
    id: "agents",
    name: "系统智能体",
    category: "ai",
    route: "/admin/studio",
    description: null,
    warn: null,
    sort: 3,
    permissions: [
      {
        id: "agents:manage",
        groupId: "agents",
        key: "agents:manage",
        name: "管理系统智能体",
        description: "管理系统智能体及其配置。",
        sort: 0,
      },
    ],
  },
  {
    id: "mcp",
    name: "连接器",
    category: "ai",
    route: "/admin/mcp",
    description: null,
    warn: null,
    sort: 4,
    permissions: [
      {
        id: "mcp:manage",
        groupId: "mcp",
        key: "mcp:manage",
        name: "管理连接器",
        description: "维护系统连接器配置及连接状态。",
        sort: 0,
      },
    ],
  },
  {
    id: "skills",
    name: "系统技能",
    category: "ai",
    route: "/admin/skills",
    description: null,
    warn: null,
    sort: 5,
    permissions: [
      {
        id: "skills:manage",
        groupId: "skills",
        key: "skills:manage",
        name: "管理系统技能",
        description: "管理系统技能及其发布配置。",
        sort: 0,
      },
    ],
  },
  {
    id: "schedules",
    name: "调度",
    category: "ops",
    route: "/admin/schedules",
    description: null,
    warn: null,
    sort: 6,
    permissions: [
      {
        id: "schedules:read",
        groupId: "schedules",
        key: "schedules:read",
        name: "查看调度",
        description: "查看系统定时任务与调度信息。",
        sort: 0,
      },
      {
        id: "schedules:manage",
        groupId: "schedules",
        key: "schedules:manage",
        name: "停用调度",
        description: "管理系统调度，同时包含查看定时任务能力。",
        sort: 1,
      },
    ],
  },
  {
    id: "tasks",
    name: "任务",
    category: "ops",
    route: "/admin/tasks",
    description: null,
    warn: null,
    sort: 7,
    permissions: [
      {
        id: "tasks:read",
        groupId: "tasks",
        key: "tasks:read",
        name: "查看任务",
        description: "查看系统任务及运行信息，操作任务需要额外权限。",
        sort: 0,
      },
      {
        id: "tasks:abort",
        groupId: "tasks",
        key: "tasks:abort",
        name: "中止任务",
        description: "终止运行中的任务，可能中断当前执行。",
        sort: 1,
      },
      {
        id: "tasks:evaluate",
        groupId: "tasks",
        key: "tasks:evaluate",
        name: "评估任务与管理基准",
        description: "查看任务并执行评估，需要任务和评估读取能力。",
        sort: 2,
      },
      {
        id: "tasks:manage",
        groupId: "tasks",
        key: "tasks:manage",
        name: "中止与评估任务",
        description: "兼容已有授权，合并任务终止与评估相关能力。",
        sort: 3,
      },
    ],
  },
  {
    id: "analytics",
    name: "统计分析",
    category: "ops",
    route: "/admin/analytics",
    description: null,
    warn: null,
    sort: 8,
    permissions: [
      {
        id: "analytics:read",
        groupId: "analytics",
        key: "analytics:read",
        name: "查看统计分析",
        description: "查看系统统计与分析数据。",
        sort: 0,
      },
    ],
  },
  {
    id: "evaluations",
    name: "评估",
    category: "ops",
    route: "/admin/evaluations",
    description: null,
    warn: null,
    sort: 9,
    permissions: [
      {
        id: "evaluations:read",
        groupId: "evaluations",
        key: "evaluations:read",
        name: "查看评估",
        description: "查看任务评估数据，依赖查看任务能力。",
        sort: 0,
      },
    ],
  },
  {
    id: "knowledge",
    name: "知识库",
    category: "content",
    route: "/admin/knowledge",
    description: null,
    warn: null,
    sort: 11,
    permissions: [
      {
        id: "knowledge:review",
        groupId: "knowledge",
        key: "knowledge:review",
        name: "管理与审核系统知识",
        description: "查看与审核知识内容。",
        sort: 0,
      },
    ],
  },
  {
    id: "billing",
    name: "计费",
    category: "content",
    route: "/admin/tiers",
    description: null,
    warn: null,
    sort: 12,
    permissions: [
      {
        id: "billing:manage",
        groupId: "billing",
        key: "billing:manage",
        name: "管理订阅、积分与邀请码",
        description: "调整计费与额度，同时包含额度流水读取能力。",
        sort: 0,
      },
    ],
  },
  {
    id: "settings",
    name: "系统设置",
    category: "ops",
    route: "/admin/settings",
    description: null,
    warn: null,
    sort: 13,
    permissions: [
      {
        id: "settings:manage",
        groupId: "settings",
        key: "settings:manage",
        name: "管理系统设置",
        description: "读取与修改系统配置。",
        sort: 0,
      },
    ],
  },
];
/** Capabilities that change security, financial or system configuration. Read-only catalog metadata. */
export const ADMIN_SENSITIVE_PERMISSIONS: readonly string[] = [
  "users:sessions:revoke",
  "users:roles:assign",
  "rbac:manage",
  "billing:manage",
  "settings:manage",
  "models:manage",
  "mcp:manage",
  "skills:manage",
  "schedules:manage",
  "tasks:abort",
];
