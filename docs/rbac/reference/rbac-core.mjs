// RBAC 参考实现（框架无关、零依赖，Node 18+）。
// 用途：作为 SPEC.md §3 的可执行定义。正式实现请移植到项目自己的技术栈，
// 并让移植后的代码通过与 rbac-core.test.mjs 相同的用例（见 ../acceptance.json）。
//
// 核心原则：组织不持有权限；权限只经 user_roles（source = manual | rule）授予到人。
// 有效权限的计算不读取组织树；组织树只在「规则执行」和「管辖范围」中使用。

const ACTIVE = new Set(["active", "启用"]);
const HIGH = new Set(["high", "高"]);

export class Rbac {
  /** @param {object} data sample-data 形状：{orgs, users, roles, permissions, role_permissions, role_rules, user_roles, org_admins} */
  constructor(data) {
    const clone = (x) => JSON.parse(JSON.stringify(x ?? []));
    this.orgs = clone(data.orgs);
    this.users = clone(data.users);
    this.roles = clone(data.roles);
    this.permissions = clone(data.permissions);
    this.rolePermissions = clone(data.role_permissions);
    this.rules = clone(data.role_rules);
    this.userRoles = clone(data.user_roles).map((r) => ({ expires_at: null, review_status: "ok", ...r }));
    this.orgAdmins = clone(data.org_admins);
    this.audit = [];
  }

  // ---------- 索引与工具 ----------
  org(id) {
    return this.orgs.find((o) => o.id === id);
  }
  user(id) {
    return this.users.find((u) => u.id === id);
  }
  isActive(userId) {
    const u = this.user(userId);
    return !!u && ACTIVE.has(u.status);
  }
  isHighRisk(permId) {
    const p = this.permissions.find((x) => x.id === permId);
    return !!p && HIGH.has(p.risk ?? p.risk_level);
  }
  permsOfRole(roleId) {
    return this.rolePermissions.filter((x) => x.role_id === roleId).map((x) => x.permission_id);
  }
  rolesContaining(permId) {
    return this.rolePermissions.filter((x) => x.permission_id === permId).map((x) => x.role_id);
  }

  /** 组织 id 及其全部祖先（根 → 叶）。只用于规则匹配与管辖范围。 */
  orgChain(orgId) {
    const chain = [];
    const seen = new Set();
    while (orgId && !seen.has(orgId)) {
      seen.add(orgId);
      chain.unshift(orgId);
      orgId = this.org(orgId)?.parent_id;
    }
    return chain;
  }

  // ---------- 鉴权（SPEC §3） ----------
  /** 员工当前有效的角色记录（已排除过期）。不读取组织树。 */
  getUserRoles(userId, now = new Date()) {
    return this.userRoles.filter((r) => r.user_id === userId && (!r.expires_at || new Date(r.expires_at) > now));
  }

  /** Map<permissionId, Array<{role_id, source, rule_id}>> */
  getEffectivePermissions(userId, now = new Date()) {
    const out = new Map();
    for (const r of this.getUserRoles(userId, now)) {
      for (const p of this.permsOfRole(r.role_id)) {
        if (!out.has(p)) out.set(p, []);
        out.get(p).push({ role_id: r.role_id, source: r.source, rule_id: r.rule_id ?? null });
      }
    }
    return out;
  }

  check(userId, permId, now = new Date()) {
    return this.isActive(userId) && this.getEffectivePermissions(userId, now).has(permId);
  }

  /** 权限校验面板用：结论 + 全部路径 + 拒绝时可授予的角色 */
  explain(userId, permId, now = new Date()) {
    const paths = this.isActive(userId) ? (this.getEffectivePermissions(userId, now).get(permId) ?? []) : [];
    return { allowed: paths.length > 0, paths, candidates: paths.length ? [] : this.rolesContaining(permId) };
  }

  // ---------- 统计（顶部指标、角色视图） ----------
  summary() {
    const active = this.users.filter((u) => ACTIVE.has(u.status));
    const hasHigh = (uid) => [...this.getEffectivePermissions(uid).keys()].some((p) => this.isHighRisk(p));
    return {
      users: this.users.length,
      active_users: active.length,
      rules: this.rules.filter((r) => r.enabled !== false).length,
      rule_grants: this.userRoles.filter((r) => r.source === "rule").length,
      roles: this.roles.length,
      permissions: this.permissions.length,
      high_risk_users: active.filter((u) => hasHigh(u.id)).length,
      manual_grants: this.userRoles.filter((r) => r.source === "manual").length,
      active_without_roles: active.filter((u) => this.getUserRoles(u.id).length === 0).length,
    };
  }

  /** 角色拥有者按来源分组：{ total, manual, rules: {ruleId: n} } */
  roleOwners(roleId) {
    const recs = this.userRoles.filter((r) => r.role_id === roleId);
    const rules = {};
    for (const r of recs) if (r.source === "rule") rules[r.rule_id] = (rules[r.rule_id] ?? 0) + 1;
    return {
      total: new Set(recs.map((r) => r.user_id)).size,
      manual: recs.filter((r) => r.source === "manual").length,
      rules,
    };
  }

  // ---------- 管辖范围 ----------
  /** adminId 是否可以管理 userId 的授权（管理员管辖组织 ∈ 员工组织链） */
  canManage(adminId, userId) {
    const u = this.user(userId);
    if (!u) return false;
    const chain = new Set(this.orgChain(u.org_id));
    return this.orgAdmins.some((a) => a.user_id === adminId && chain.has(a.org_id));
  }

  // ---------- 规则引擎（SPEC §3「入职规则的执行」） ----------
  ruleMatches(rule, user) {
    if (!rule || rule.enabled === false || !ACTIVE.has(user.status)) return false;
    if ((rule.excluded_user_ids ?? []).includes(user.id)) return false;
    return rule.include_children === false
      ? user.org_id === rule.org_id
      : this.orgChain(user.org_id).includes(rule.org_id);
  }

  #grantRule(user, rule, actor) {
    const exists = this.userRoles.some((r) => r.user_id === user.id && r.source === "rule" && r.rule_id === rule.id);
    if (exists) return false;
    this.userRoles.push({
      user_id: user.id,
      role_id: rule.role_id,
      source: "rule",
      rule_id: rule.id,
      expires_at: null,
      review_status: "ok",
    });
    this.audit.push({ actor, action: "rule_grant", user_id: user.id, role_id: rule.role_id, rule_id: rule.id });
    return true;
  }

  #revokeWhere(pred, action, actor) {
    const removed = this.userRoles.filter(pred);
    this.userRoles = this.userRoles.filter((r) => !pred(r));
    for (const r of removed)
      this.audit.push({ actor, action, user_id: r.user_id, role_id: r.role_id, rule_id: r.rule_id ?? null });
    return removed.length;
  }

  /** 规则新建 / 启用：为所有符合条件的启用员工写入记录。返回新增条数。 */
  applyRule(rule, actor = "system") {
    const existing = this.rules.findIndex((r) => r.id === rule.id);
    if (existing >= 0) this.rules[existing] = { ...rule };
    else this.rules.push({ ...rule });
    let n = 0;
    for (const u of this.users) if (this.ruleMatches(rule, u) && this.#grantRule(u, rule, actor)) n++;
    return n;
  }

  /** 规则停用 / 删除：删除该规则产生的全部记录。 */
  disableRule(ruleId, actor = "system") {
    const rule = this.rules.find((r) => r.id === ruleId);
    if (rule) rule.enabled = false;
    return this.#revokeWhere((r) => r.source === "rule" && r.rule_id === ruleId, "rule_revoke", actor);
  }

  /** 规则修改：先按旧规则撤销，再按新规则写入。 */
  updateRule(rule, actor = "system") {
    this.#revokeWhere((r) => r.source === "rule" && r.rule_id === rule.id, "rule_revoke", actor);
    return this.applyRule({ ...rule, enabled: rule.enabled !== false }, actor);
  }

  /** HR 同步：新员工加入。 */
  onUserJoin(user, actor = "hr-sync") {
    this.users.push({ ...user });
    for (const rule of this.rules) if (this.ruleMatches(rule, user)) this.#grantRule(user, rule, actor);
  }

  /** HR 同步：调部门。不再命中的规则记录删除；手动记录保留并标记待复核；新命中的规则写入。 */
  onUserMove(userId, newOrgId, actor = "hr-sync") {
    const u = this.user(userId);
    if (!u) return;
    u.org_id = newOrgId;
    this.#revokeWhere(
      (r) =>
        r.user_id === userId &&
        r.source === "rule" &&
        !this.ruleMatches(
          this.rules.find((x) => x.id === r.rule_id),
          u,
        ),
      "rule_revoke",
      actor,
    );
    for (const r of this.userRoles) if (r.user_id === userId && r.source === "manual") r.review_status = "needs_review";
    for (const rule of this.rules) if (this.ruleMatches(rule, u)) this.#grantRule(u, rule, actor);
  }

  /** HR 同步：员工停用。删除其全部记录。 */
  onUserDisable(userId, actor = "hr-sync") {
    const u = this.user(userId);
    if (u) u.status = "disabled";
    return this.#revokeWhere((r) => r.user_id === userId, "disable_revoke", actor);
  }

  /** 定时任务：手动授权到期。 */
  expireManual(now = new Date(), actor = "scheduler") {
    return this.#revokeWhere(
      (r) => r.source === "manual" && r.expires_at && new Date(r.expires_at) <= now,
      "expire_revoke",
      actor,
    );
  }

  // ---------- 变更单（SPEC §6.2 的 JSON） ----------
  /** 预览：返回影响人数（有效权限发生变化的员工）、高危条目数。不修改当前实例。 */
  previewChangeSet(cs) {
    const after = new Rbac(this.snapshot());
    after.applyChangeSet(cs, "preview");
    const affected = this.users
      .filter((u) => {
        const a = [...this.getEffectivePermissions(u.id).keys()].sort().join();
        const b = [...after.getEffectivePermissions(u.id).keys()].sort().join();
        return a !== b;
      })
      .map((u) => u.id);
    const highItems =
      (cs.role_permissions?.grant ?? []).filter((g) => after.isHighRisk(g.permission_id)).length +
      (cs.created_permissions ?? []).filter((p) => HIGH.has(p.risk ?? p.risk_level)).length;
    const items =
      (cs.created_roles?.length ?? 0) +
      (cs.created_permissions?.length ?? 0) +
      (cs.role_permissions?.grant?.length ?? 0) +
      (cs.role_permissions?.revoke?.length ?? 0) +
      (cs.rules?.create?.length ?? 0) +
      (cs.rules?.update?.length ?? 0) +
      (cs.rules?.disable?.length ?? 0) +
      (cs.manual_grants?.assign?.length ?? 0) +
      (cs.manual_grants?.unassign?.length ?? 0);
    const needsSecurity =
      highItems > 0 || affected.length > 200 || (cs.rules?.create?.length ?? 0) + (cs.rules?.update?.length ?? 0) > 0;
    return {
      items,
      affected_users: affected.length,
      affected_user_ids: affected,
      high_risk_items: highItems,
      approver: needsSecurity ? "security" : "org_admin",
    };
  }

  /** 执行变更单（审批通过后，在一个事务内）。 */
  applyChangeSet(cs, actor = "change-request") {
    for (const r of cs.created_roles ?? []) this.roles.push({ ...r });
    for (const p of cs.created_permissions ?? []) this.permissions.push({ ...p });
    for (const g of cs.role_permissions?.revoke ?? [])
      this.rolePermissions = this.rolePermissions.filter(
        (x) => !(x.role_id === g.role_id && x.permission_id === g.permission_id),
      );
    for (const g of cs.role_permissions?.grant ?? [])
      if (!this.rolePermissions.some((x) => x.role_id === g.role_id && x.permission_id === g.permission_id))
        this.rolePermissions.push({ ...g });
    let seq = this.rules.length;
    for (const r of cs.rules?.create ?? [])
      this.applyRule(
        { id: r.id ?? `R${++seq}`, enabled: true, include_children: true, excluded_user_ids: [], ...r },
        actor,
      );
    for (const r of cs.rules?.update ?? []) this.updateRule(r, actor);
    for (const id of cs.rules?.disable ?? []) this.disableRule(id, actor);
    for (const a of cs.manual_grants?.unassign ?? [])
      this.#revokeWhere(
        (x) => x.user_id === a.user_id && x.role_id === a.role_id && x.source === "manual",
        "manual_revoke",
        actor,
      );
    for (const a of cs.manual_grants?.assign ?? []) {
      if (!this.userRoles.some((x) => x.user_id === a.user_id && x.role_id === a.role_id && x.source === "manual")) {
        this.userRoles.push({
          user_id: a.user_id,
          role_id: a.role_id,
          source: "manual",
          rule_id: null,
          expires_at: a.expires_at ?? null,
          review_status: "ok",
        });
        this.audit.push({ actor, action: "manual_grant", user_id: a.user_id, role_id: a.role_id });
      }
    }
  }

  snapshot() {
    return {
      orgs: this.orgs,
      users: this.users,
      roles: this.roles,
      permissions: this.permissions,
      role_permissions: this.rolePermissions,
      role_rules: this.rules,
      user_roles: this.userRoles,
      org_admins: this.orgAdmins,
    };
  }
}

/** 读取 sample-data 目录（Node 环境） */
export async function loadSampleData(dir) {
  const { readFile } = await import("node:fs/promises");
  const names = ["orgs", "users", "roles", "permissions", "role_permissions", "role_rules", "user_roles", "org_admins"];
  const data = {};
  for (const n of names) data[n] = JSON.parse(await readFile(new URL(`${n}.json`, dir), "utf8"));
  return data;
}
