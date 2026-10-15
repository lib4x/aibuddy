-- RBAC 参考建表（PostgreSQL，v2：以人为中心）。字段含义见 SPEC.md §3–§4。
-- 组织不持有权限：没有 org_roles 表；权限只经 user_roles 授予到人。
-- 如项目使用其他数据库或 ORM，请让 Claude Code 按项目现有迁移方式改写。

CREATE TABLE orgs (
  id          VARCHAR(64) PRIMARY KEY,
  name        VARCHAR(128) NOT NULL,
  parent_id   VARCHAR(64) REFERENCES orgs(id),
  path        VARCHAR(1024) NOT NULL,          -- 例：/o1/o2/o23/
  sort        INT NOT NULL DEFAULT 0
);
CREATE INDEX idx_orgs_parent ON orgs(parent_id);
CREATE INDEX idx_orgs_path ON orgs(path varchar_pattern_ops);

CREATE TABLE users (
  id          VARCHAR(64) PRIMARY KEY,
  name        VARCHAR(128) NOT NULL,
  org_id      VARCHAR(64) NOT NULL REFERENCES orgs(id),
  status      VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled'))
);
CREATE INDEX idx_users_org ON users(org_id);

CREATE TABLE roles (
  id          VARCHAR(64) PRIMARY KEY,         -- 即角色编码，如 data_analyst
  name        VARCHAR(128) NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  status      VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  is_system   BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE permissions (
  id          VARCHAR(64) PRIMARY KEY,         -- 即权限编码，如 order.refund
  name        VARCHAR(128) NOT NULL,
  module      VARCHAR(64) NOT NULL,
  risk_level  VARCHAR(8) NOT NULL CHECK (risk_level IN ('low', 'medium', 'high'))
);

CREATE TABLE role_permissions (
  role_id       VARCHAR(64) NOT NULL REFERENCES roles(id),
  permission_id VARCHAR(64) NOT NULL REFERENCES permissions(id),
  PRIMARY KEY (role_id, permission_id)
);

-- 入职规则：成员属于某组织（可含下级）→ 自动授予某角色
CREATE TABLE role_rules (
  id                VARCHAR(64) PRIMARY KEY,
  name              VARCHAR(128) NOT NULL,
  org_id            VARCHAR(64) NOT NULL REFERENCES orgs(id),
  include_children  BOOLEAN NOT NULL DEFAULT TRUE,
  role_id           VARCHAR(64) NOT NULL REFERENCES roles(id),
  enabled           BOOLEAN NOT NULL DEFAULT TRUE,
  excluded_user_ids JSONB NOT NULL DEFAULT '[]'
);

-- 员工-角色：唯一的授权关系。source = manual（手动/批量）或 rule（入职规则执行结果）
CREATE TABLE user_roles (
  id            BIGSERIAL PRIMARY KEY,
  user_id       VARCHAR(64) NOT NULL REFERENCES users(id),
  role_id       VARCHAR(64) NOT NULL REFERENCES roles(id),
  source        VARCHAR(8) NOT NULL CHECK (source IN ('manual', 'rule')),
  rule_id       VARCHAR(64) REFERENCES role_rules(id),
  expires_at    TIMESTAMPTZ,
  reason        TEXT,
  granted_by    VARCHAR(64),
  granted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  review_status VARCHAR(16) NOT NULL DEFAULT 'ok' CHECK (review_status IN ('ok', 'needs_review')),
  CHECK ((source = 'rule') = (rule_id IS NOT NULL))
);
CREATE UNIQUE INDEX uq_user_roles ON user_roles(user_id, role_id, source, COALESCE(rule_id, ''));
CREATE INDEX idx_user_roles_user ON user_roles(user_id);
CREATE INDEX idx_user_roles_rule ON user_roles(rule_id);

-- 管辖范围：某人可管理该组织及其全部下级成员的授权
CREATE TABLE org_admins (
  user_id     VARCHAR(64) NOT NULL REFERENCES users(id),
  org_id      VARCHAR(64) NOT NULL REFERENCES orgs(id),
  PRIMARY KEY (user_id, org_id)
);

-- 关系版本号：任一关系表写入时 +1，用于变更单冲突检测
CREATE TABLE rbac_version (
  id          SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version     BIGINT NOT NULL DEFAULT 0
);
INSERT INTO rbac_version (id, version) VALUES (1, 0);

CREATE TABLE change_requests (
  id             BIGSERIAL PRIMARY KEY,
  author_id      VARCHAR(64) NOT NULL REFERENCES users(id),
  status         VARCHAR(16) NOT NULL CHECK (status IN ('submitted', 'conflict', 'pending', 'applied', 'rejected', 'withdrawn')),
  base_version   BIGINT NOT NULL,
  reason         TEXT NOT NULL DEFAULT '',
  notify_users   BOOLEAN NOT NULL DEFAULT FALSE,
  approver_group VARCHAR(64),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at     TIMESTAMPTZ,
  decided_by     VARCHAR(64) REFERENCES users(id),
  decision_note  TEXT
);

CREATE TABLE change_items (
  id          BIGSERIAL PRIMARY KEY,
  request_id  BIGINT NOT NULL REFERENCES change_requests(id),
  type        VARCHAR(32) NOT NULL CHECK (type IN ('create_role', 'create_permission', 'grant', 'revoke', 'rule_create', 'rule_update', 'rule_disable', 'assign', 'unassign')),
  payload     JSONB NOT NULL,
  status      VARCHAR(16) NOT NULL DEFAULT 'pending'
);
CREATE INDEX idx_change_items_req ON change_items(request_id);

CREATE TABLE rbac_drafts (
  user_id     VARCHAR(64) PRIMARY KEY REFERENCES users(id),
  draft       JSONB NOT NULL,
  base_version BIGINT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id          BIGSERIAL PRIMARY KEY,
  actor_id    VARCHAR(64) NOT NULL,
  action      VARCHAR(32) NOT NULL,
  target_type VARCHAR(32) NOT NULL,
  target_id   VARCHAR(128) NOT NULL,
  before      JSONB,
  after       JSONB,
  request_id  BIGINT REFERENCES change_requests(id),
  at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_target ON audit_logs(target_type, target_id);
CREATE INDEX idx_audit_actor ON audit_logs(actor_id, at);
