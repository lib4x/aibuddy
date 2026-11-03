import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";

import { createRbacService, getRbacPermissionCatalog } from "@aibuddy/core";

import { synchronizeRbacRules } from "../../../../packages/core/src/services/rbac-rule-engine";
import type { Database } from "../db";
import * as schema from "../db/schemas";
import { createRbacRepository } from "../repositories/rbac-repository";

const migration = (name: string) => readFileSync(new URL(`../../drizzle/${name}.sql`, import.meta.url), "utf8");

test("the complete migration chain creates the consolidated RBAC schema on an empty database", async () => {
  const pg = new PGlite();
  try {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const entry of journal.entries) await pg.exec(migration(entry.tag));
    const tables = await pg.query(
      "select table_name from information_schema.tables where table_schema='public' and table_name like 'rbac_%'",
    );
    assert.equal(tables.rows.length, 12);
    assert.equal(
      (await pg.query("select * from information_schema.columns where table_name='user' and column_name='org_id'")).rows
        .length,
      0,
    );
    const repo = createRbacRepository(drizzle(pg, { schema }) as unknown as Database);
    await repo.transaction((tx) => tx.synchronizePermissions(getRbacPermissionCatalog()));
    assert.equal((await repo.listPermissions()).length, getRbacPermissionCatalog().length);
  } finally {
    await pg.close();
  }
});

test("RBAC storage enforces current catalog, grant sources, review metadata and database constraints", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`create table "user" (id text primary key, name text not null, email text not null default '', updated_at timestamptz default now());
      create table role (id text); create table user_role (id text);
      create table rbac_permission (id text); create table rbac_role_permission (id text);
      create table rbac_permission_group (id text);`);
    await pg.exec(migration("0015_rbac_v2"));
    await pg.exec(migration("0016_rbac_org_member"));
    await pg.exec(migration("0017_rbac_consolidation"));
    await pg.exec(migration("0018_role_purpose"));
    await pg.exec(migration("0019_role_translations"));
    await pg.exec(migration("0020_change_impact"));
    await pg.exec(`insert into rbac_org values ('a','A',null,'/a/',0), ('b','B',null,'/b/',0);
      insert into "user" (id,name) values ('one','One'), ('two','Two');
      insert into rbac_org_member (org_id,user_id) values ('a','one'), ('b','one'), ('b','two');
      insert into rbac_role (id,name) values ('reader','Reader'), ('editor','Editor');
      insert into rbac_rule (id,name,org_id,role_id) values ('r','A readers','a','reader');`);
    const repo = createRbacRepository(drizzle(pg, { schema }) as unknown as Database);
    await repo.grantRoleManual({ userId: "one", roleId: "reader" });
    await synchronizeRbacRules(repo);
    assert.equal((await repo.listUserRoles("one")).length, 2);
    await repo.upsertRule({
      id: "r",
      name: "A readers",
      orgId: "a",
      roleId: "reader",
      includeChildren: true,
      enabled: false,
      excludedUserIds: [],
    });
    await synchronizeRbacRules(repo);
    assert.equal((await repo.listUserRoles("one")).length, 1);
    assert.equal((await repo.listUserRoles("one"))[0].source, "manual");
    await assert.rejects(
      pg.exec("insert into rbac_user_role (user_id,role_id,source) values ('one','reader','rule')"),
      /source_check/,
    );
    await assert.rejects(
      pg.exec("insert into rbac_user_role (user_id,role_id,source,rule_id) values ('one','reader','manual','r')"),
      /source_check/,
    );
    await assert.rejects(pg.exec("insert into rbac_version (id,version) values (2,0)"), /singleton_check/);
    await pg.exec(`insert into rbac_permission (id,name,module) values ('removed:read','Removed','removed');
      insert into rbac_role_permission (role_id,permission_id) values ('reader','removed:read'), ('editor','users:read');`);
    assert((await repo.transaction((tx) => tx.synchronizePermissions(getRbacPermissionCatalog()))) > 0);
    assert.equal(await repo.transaction((tx) => tx.synchronizePermissions(getRbacPermissionCatalog())), 0);
    assert.equal((await pg.query("select * from rbac_permission where id='removed:read'")).rows.length, 0);
    assert.equal(
      (await pg.query("select * from rbac_role_permission where permission_id='removed:read'")).rows.length,
      0,
    );
    assert.equal(
      (
        await pg.query<{ risk_level: string }>(
          "select risk_level from rbac_permission where id='users:sessions:revoke'",
        )
      ).rows[0]?.risk_level,
      "high",
    );
    const priorManual = (await repo.listUserRoles("one")).find((grant) => grant.source === "manual")!;
    await repo.markManualGrantsNeedsReview("one");
    await createRbacService(repo).confirmGrantReview("one", "reader", await repo.getVersion(), "two");
    const reviewed = (await repo.listUserRoles("one")).find((grant) => grant.source === "manual")!;
    assert.deepEqual(reviewed, { ...priorManual, reviewStatus: "ok" });
    await repo.writeAuditLog({
      actorId: "two",
      action: "org.member.transfer",
      targetType: "org",
      targetId: "b",
      before: { userId: "one" },
      after: { userId: "one" },
    });
    await repo.writeAuditLog({
      actorId: "two",
      action: "grant.created",
      targetType: "user_role",
      targetId: "someone:reader",
    });
    const memberAudit = await repo.queryAuditLog({ memberId: "one", page: 1, pageSize: 20 });
    assert.equal(memberAudit.total, 2);
    assert(memberAudit.items.every((entry) => entry.targetId !== "someone:reader"));
    await repo.writeAuditLog({
      actorId: "one",
      action: "role.updated",
      targetType: "role",
      targetId: "reader",
      requestId: 77,
      after: { name: "名称_100%" },
    });
    await repo.writeAuditLog({
      actorId: "two",
      action: "rule.failed",
      targetType: "rule",
      targetId: "r",
      requestId: 77,
    });
    await repo.writeAuditLog({ actorId: "one", action: "org.updated", targetType: "org", targetId: "77" });
    await repo.writeAuditLog({
      actorId: "one",
      action: "role.created",
      targetType: "role",
      targetId: "editor",
      after: { name: "名称X100Y" },
    });
    const linkedAudit = await repo.queryAuditLog({ requestId: 77, page: 1, pageSize: 1 });
    assert.equal(linkedAudit.total, 2);
    assert.equal(linkedAudit.items.length, 1);
    assert.equal((await repo.queryAuditLog({ requestId: 77, result: "failed", page: 1, pageSize: 20 })).total, 1);
    assert.equal(
      (
        await repo.queryAuditLog({
          requestId: 77,
          actorId: "one",
          targetType: "role",
          result: "success",
          page: 1,
          pageSize: 20,
        })
      ).total,
      1,
    );
    assert.equal(
      (await repo.queryAuditLog({ search: "编辑角色", actionKeys: ["role_updated"], page: 1, pageSize: 20 })).total,
      1,
    );
    assert.equal((await repo.queryAuditLog({ search: "名称_100%", page: 1, pageSize: 20 })).total, 1);
    assert.equal((await repo.queryAuditLog({ search: "Reader", targetType: "role", page: 1, pageSize: 20 })).total, 1);
    assert.equal((await repo.queryAuditLog({ since: "2099-01-01T00:00:00Z", page: 1, pageSize: 20 })).total, 0);
    const change = await repo.createChangeRequest({
      authorId: "one",
      baseVersion: await repo.getVersion(),
      reason: "Update profiles",
      impact: {
        version: await repo.getVersion(),
        stale: false,
        items: 1,
        affectedUsers: 0,
        affectedUserIds: [],
        highRiskItems: 0,
        approver: "rbac_manager",
        members: [],
        addedPermissionIds: [],
        removedPermissionIds: [],
      },
    });
    await repo.createChangeItems([
      { requestId: change.id, type: "grant", payload: { roleId: "editor", permissionId: "users:update" } },
    ]);
    await createRbacService(repo).approveChangeRequest(change.id, "two");
    const approved = await repo.getChangeRequestWithItems(change.id);
    assert.equal(approved?.request.reviewedBy, "two");
    assert(approved?.request.reviewedAt);
    assert.equal("notifyUsers" in approved!.request, false);
    assert.equal("approverGroup" in approved!.request, false);
    const audit = await repo.queryAuditLog({
      page: 1,
      pageSize: 20,
      targetType: "change_request",
      targetId: String(change.id),
    });
    assert.equal(audit.items[0].requestId, change.id);
    await assert.rejects(pg.exec("update rbac_change_request set status='unknown'"), /status_check/);
    await pg.exec(`insert into rbac_role (id,name) values ('expired','Expired');
      insert into rbac_user_role (user_id,role_id,source,expires_at) values ('one','expired','manual',now()-interval '1 day');`);
    assert.equal(await repo.deleteRole("expired"), true);
    assert.equal((await pg.query("select * from rbac_user_role where role_id='expired'")).rows.length, 0);
  } finally {
    await pg.close();
  }
});

test("role permission drafts merge, submit and discard in isolation; purpose persists without changing grants", async () => {
  const pg = new PGlite();
  try {
    const journal = JSON.parse(readFileSync(new URL("../../drizzle/meta/_journal.json", import.meta.url), "utf8")) as {
      entries: { tag: string }[];
    };
    for (const entry of journal.entries) await pg.exec(migration(entry.tag));
    const repo = createRbacRepository(drizzle(pg, { schema }) as unknown as Database),
      service = createRbacService(repo);
    await repo.transaction((tx) => tx.synchronizePermissions(getRbacPermissionCatalog()));
    await pg.exec(
      `insert into "user" (id,name,email) values ('author','Author','author@example.test'),('reviewer','Reviewer','reviewer@example.test');`,
    );
    await service.createRole(
      {
        name: "reader",
        displayName: "Reader",
        purpose: "Read records",
        translations: {
          en: { name: "Record reader", purpose: "Inspect records", description: "Only inspect records" },
        },
        permissionKeys: ["users:read"],
      },
      "author",
    );
    await service.createRole({ name: "editor", displayName: "Editor", permissionKeys: ["users:read"] }, "author");
    assert.equal((await service.listRoles()).find((role) => role.id === "reader")?.purpose, "Read records");
    const version = await repo.getVersion();
    await service.saveDraft(
      "author",
      {
        baseVersion: version,
        reason: "",
        rolePermissions: { grant: [{ roleId: "editor", permissionId: "tasks:read" }], revoke: [] },
      },
      version,
    );
    await service.saveDraft(
      "author",
      {
        baseVersion: version,
        reason: "",
        rolePermissions: { grant: [{ roleId: "reader", permissionId: "users:update" }], revoke: [] },
      },
      version,
      "reader",
    );
    const draft = await service.getDraft("author");
    assert.equal(draft?.draft.rolePermissions?.grant.length, 2);
    await assert.rejects(
      service.submitDraft("author", {
        reason: "Reader scope",
        roleId: "reader",
        expectedDraftUpdatedAt: "2000-01-01T00:00:00Z",
      }),
      /preview again/,
    );
    const request = await service.submitDraft("author", {
      reason: "Reader scope",
      roleId: "reader",
      expectedDraftUpdatedAt: draft!.updatedAt,
    });
    assert.equal(request.items.length, 1);
    assert(request.impact);
    const requestPreview = await service.previewChangeRequest(request.id);
    assert.equal(requestPreview.stale, false);
    assert.deepEqual(request.items[0].payload, { roleId: "reader", permissionId: "users:update" });
    assert.deepEqual((await service.getDraft("author"))?.draft.rolePermissions?.grant, [
      { roleId: "editor", permissionId: "tasks:read" },
    ]);
    await service.clearDraft("author", "reader");
    assert.equal((await service.getDraft("author"))?.draft.rolePermissions?.grant.length, 1);
    await service.approveChangeRequest(request.id, "reviewer", {
      expectedVersion: requestPreview.version,
      reason: "Reviewed access differences",
    });
    const savedImpact = await service.previewChangeRequest(request.id);
    assert.deepEqual(savedImpact, requestPreview);
    assert.equal((await service.getChangeRequestDetail(request.id)).reviewReason, "Reviewed access differences");
    const snapshotPermissions = await repo.listPermissionsForRole("reader");
    await repo.setRolePermissions("reader", []);
    assert.deepEqual(
      await service.previewChangeRequest(request.id),
      savedImpact,
      "completed requests use the saved impact instead of live configuration",
    );
    await repo.setRolePermissions("reader", snapshotPermissions);
    assert((await repo.listPermissionsForRole("reader")).includes("users:update"));
    assert(!(await repo.listPermissionsForRole("editor")).includes("tasks:read"));
    await assert.rejects(
      service.saveDraft(
        "author",
        { baseVersion: await repo.getVersion(), reason: "" },
        await repo.getVersion(),
        "editor",
      ),
      /outdated/,
    );
    await service.clearDraft("author", "editor");
    assert.equal(await service.getDraft("author"), null);
    await service.updateRole(
      "reader",
      { purpose: "Maintain records", configurationVersion: await repo.getVersion() },
      "author",
    );
    assert.equal((await service.listRoles()).find((role) => role.id === "reader")?.purpose, "Maintain records");
    const originalPermissions = await repo.listPermissionsForRole("reader");
    await service.updateRole(
      "reader",
      {
        translations: {
          zh: { name: "资料阅读员", purpose: "资料查询", description: "仅查看资料" },
          en: { name: "Record reader" },
        },
        configurationVersion: await repo.getVersion(),
      },
      "author",
    );
    const localized = (await service.listRoles()).find((role) => role.id === "reader")!;
    assert.equal(localized.id, "reader");
    assert.equal(localized.name, "Reader");
    assert.equal(localized.translations?.zh?.name, "资料阅读员");
    assert.deepEqual(await repo.listPermissionsForRole("reader"), originalPermissions);
    const options = await service.listAssignableRoles(false);
    assert.deepEqual(options.find((role) => role.id === "reader")?.translations?.zh, { name: "资料阅读员" });
    await service.updateRole("reader", { translations: {}, configurationVersion: await repo.getVersion() }, "author");
    assert.deepEqual((await service.listRoles()).find((role) => role.id === "reader")?.translations, {});
    await repo.createRole({ id: "admin", name: "Admin", description: "", isSystem: true });
    await assert.rejects(
      service.updateRole("admin", { translations: { en: { name: "Changed" } } }, "author"),
      /protected/,
    );
    const nextVersion = await repo.getVersion();
    await service.saveDraft(
      "author",
      {
        baseVersion: nextVersion,
        reason: "Localized role",
        createdRoles: [
          {
            id: "localized",
            name: "Default name",
            description: "Default description",
            translations: { en: { name: "Localized name" } },
          },
        ],
      },
      nextVersion,
    );
    const localizedRequest = await service.submitDraft("author", { reason: "Localized role" });
    await service.approveChangeRequest(localizedRequest.id, "reviewer");
    assert.equal(
      (await service.listRoles()).find((role) => role.id === "localized")?.translations?.en?.name,
      "Localized name",
    );

    assert((await repo.listPermissionsForRole("reader")).includes("users:update"));
  } finally {
    await pg.close();
  }
});
