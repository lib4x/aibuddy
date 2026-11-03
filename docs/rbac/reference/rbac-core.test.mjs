// 运行：node --test docs/rbac/reference/rbac-core.test.mjs   （Node 18+，零依赖）
// 每个用例对应 ../acceptance.json 的一项；正式实现移植后应有一一对应的测试。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { loadSampleData, Rbac } from "./rbac-core.mjs";

const data = await loadSampleData(new URL("../sample-data/", import.meta.url));
const A = JSON.parse(await readFile(new URL("../acceptance.json", import.meta.url), "utf8"));
const fresh = () => new Rbac(data);
const sortBy = (xs) => [...xs].sort();

test("summary：顶部六项指标", () => {
  assert.deepEqual(fresh().summary(), A.summary);
});

test("users：员工的角色（含来源）与有效权限", () => {
  const r = fresh();
  for (const u of A.users) {
    const perms = r.getEffectivePermissions(u.id);
    assert.equal(perms.size, u.permission_count, u.name);
    const high = [...perms.keys()].filter((p) => r.isHighRisk(p));
    if (u.high_risk_permissions) assert.deepEqual(sortBy(high), sortBy(u.high_risk_permissions), u.name);
    if (u.high_risk_count !== undefined) assert.equal(high.length, u.high_risk_count, u.name);
    if (u.roles) {
      const got = r
        .getUserRoles(u.id)
        .map((x) => ({ role_id: x.role_id, source: x.source, ...(x.source === "rule" ? { rule_id: x.rule_id } : {}) }));
      assert.deepEqual(got, u.roles, u.name);
    }
  }
});

test("checks：check() 与拒绝时的可授予角色", () => {
  const r = fresh();
  for (const c of A.checks) {
    assert.equal(r.check(c.user, c.permission), c.allowed, `${c.name} ${c.permission}`);
    if (c.candidates) assert.deepEqual(sortBy(r.explain(c.user, c.permission).candidates), sortBy(c.candidates));
  }
});

test("role_owners：角色拥有者按来源分组", () => {
  const r = fresh();
  for (const o of A.role_owners)
    assert.deepEqual(r.roleOwners(o.role), { total: o.total, manual: o.manual, rules: o.rules }, o.role);
});

test("停用员工没有任何角色，check 恒为 false", () => {
  const r = fresh();
  for (const id of A.disabled_users_have_no_roles) {
    assert.equal(r.getUserRoles(id).length, 0, id);
    for (const p of r.permissions) assert.equal(r.check(id, p.id), false);
  }
});

test("有效权限计算不读取组织树", () => {
  const r = fresh();
  r.orgs = []; // 移除组织树后结果不变
  assert.equal(
    r.getEffectivePermissions(A.permissions_do_not_read_org_tree.user).size,
    A.permissions_do_not_read_org_tree.permission_count,
  );
});

test("调部门：规则角色撤销，手动角色保留并待复核", () => {
  const r = fresh();
  r.onUserMove(A.move.user, A.move.to_org);
  const got = r
    .getUserRoles(A.move.user)
    .map((x) => ({ role_id: x.role_id, source: x.source, review_status: x.review_status }));
  assert.deepEqual(got, A.move.expect_roles);
});

test("管辖范围", () => {
  const r = fresh();
  for (const s of A.scope) assert.equal(r.canManage(s.admin, s.user), s.can_manage, `${s.admin}→${s.user}`);
});

test("变更单：预览、生效、新员工自动获得", () => {
  const r = fresh();
  const cs = A.changeset;
  const pv = r.previewChangeSet(cs.input);
  assert.deepEqual(
    { items: pv.items, affected_users: pv.affected_users, high_risk_items: pv.high_risk_items, approver: pv.approver },
    cs.preview,
  );
  assert.equal(r.roles.length, 9, "预览不得修改当前数据");

  r.applyChangeSet(cs.input);
  for (const a of cs.after) {
    const users = a.users_in_org
      ? r.users.filter((u) => u.org_id === a.users_in_org && r.isActive(u.id))
      : r.users.filter((u) => r.getUserRoles(u.id).some((x) => x.role_id === a.users_with_role));
    assert.equal(users.length, a.count);
    for (const u of users) {
      assert.equal(r.check(u.id, a.permission), a.allowed, `${u.id} ${a.permission}`);
      if (a.role_source)
        assert.ok(
          r
            .getUserRoles(u.id)
            .some(
              (x) =>
                x.role_id === a.role_source.role_id &&
                x.source === a.role_source.source &&
                x.rule_id === a.role_source.rule_id,
            ),
        );
    }
  }
  assert.ok(r.audit.length > 0, "生效必须写审计");

  r.onUserJoin(cs.new_hire.user);
  assert.ok(
    r
      .getUserRoles(cs.new_hire.user.id)
      .some((x) => x.role_id === cs.new_hire.expect_role && x.source === cs.new_hire.expect_source),
  );
});

test("规则停用：撤销该规则产生的全部记录", () => {
  const r = fresh();
  const n = r.disableRule("R1");
  assert.equal(n, 46);
  assert.equal(r.roleOwners("developer").total, 0);
});

test("手动授权到期自动撤销", () => {
  const r = fresh();
  const rec = r.userRoles.find((x) => x.user_id === "u043" && x.source === "manual");
  rec.expires_at = "2020-01-01T00:00:00Z";
  assert.equal(r.check("u043", "sys.config"), false, "过期即不生效");
  assert.equal(r.expireManual(new Date("2026-01-01")), 1);
});
