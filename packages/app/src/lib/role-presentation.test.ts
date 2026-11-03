import assert from "node:assert/strict";
import { test } from "node:test";

import { newRoleSchema, roleUpdateSchema } from "@aibuddy/common";

import { computeRolePresentation } from "./role-presentation";

const role = {
  id: "custom-id",
  name: "默认名称",
  purpose: "默认职责",
  description: "默认说明",
  isSystem: false,
  translations: { en: { name: "Operations", description: "Work on operations" }, zh: { name: "产品运营" } },
};

test("custom roles localize each field with regional-language and default fallbacks without changing identity", () => {
  assert.deepEqual(computeRolePresentation(role, "en-US"), {
    name: "Operations",
    purpose: "默认职责",
    description: "Work on operations",
  });
  assert.equal(computeRolePresentation(role, "zh-CN").name, "产品运营");
  assert.equal(computeRolePresentation(role, "fr").name, "默认名称");
  assert.equal(computeRolePresentation({ ...role, name: "", translations: {} }, "en").name, "custom-id");
  assert.equal(computeRolePresentation({ ...role, translations: { en: { name: "  " } } }, "en").name, "默认名称");
  assert.equal(role.id, "custom-id");
});

test("system roles use the supplied language-pack text and ignore database translations", () => {
  const system = { ...role, id: "admin", isSystem: true };
  assert.deepEqual(
    computeRolePresentation(system, "en", {
      name: "Administrator",
      purpose: "Governance",
      description: "Protected identity",
    }),
    { name: "Administrator", purpose: "Governance", description: "Protected identity" },
  );
  assert.equal(computeRolePresentation(system, "en").name, "默认名称");
});

test("API translation input validates languages and lengths and rejects immutable identifier writes", () => {
  assert(
    newRoleSchema.safeParse({
      name: "role-id",
      displayName: "Default",
      translations: { en: { name: "English" }, zh: { purpose: "职责" } },
    }).success,
  );
  assert(!roleUpdateSchema.safeParse({ id: "other-id", translations: {} }).success);
  assert(!roleUpdateSchema.safeParse({ translations: { fr: { name: "Unsupported" } } }).success);
  assert(!roleUpdateSchema.safeParse({ translations: { en: { name: "x".repeat(121) } } }).success);
  assert(!roleUpdateSchema.safeParse({ translations: { en: { id: "other" } } }).success);
  assert(roleUpdateSchema.safeParse({ translations: {} }).success);
});
