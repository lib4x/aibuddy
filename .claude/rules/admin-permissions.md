---
paths:
  - "packages/common/src/admin-*.ts"
  - "packages/web-admin/src/**/*.{ts,tsx}"
  - "apps/server/src/routes/admin*.ts"
  - "packages/core/src/services/rbac-service.ts"
---

# Admin permission changes

Read the complete bilingual developer guide in the adjacent docs repository:
`../aibuddy-web/src/content/docs/en/platform/admin-permissions.md` and
`../aibuddy-web/src/content/docs/zh-cn/platform/admin-permissions.md`.

- Keep business permission groups. The application owns the catalog; role editing assigns registered capabilities.
- Register admin APIs in `ADMIN_API_BINDINGS`; route paths and guards must reference the same entry.
- Declare page admission in `ADMIN_PAGE_BINDINGS`. Do not infer access from group membership or arbitrary URL prefixes.
- Bind granular controls through `ADMIN_ACTION_BINDINGS` and `useAdminAction`. Field updates must enforce every
  submitted field's capability server-side.
- Add prerequisites in `ADMIN_PERMISSION_DEPENDENCIES`. Role writes reject incomplete grants; the editor adds
  dependencies and confirms dependent removals.
- Treat dependency changes as changes to existing authorization. Do not expand `LEGACY_ADMIN_GROUP_GRANTS` to include
  new capabilities.
- Preserve built-in admin's full entry and menus even when session permissions are absent. Never use role display level
  as authorization.
- Hidden data tabs must not mount unauthorized queries. Shared personal-resource routes retain ownership checks.
- Run `pnpm test:rbac`, server typecheck and web `tsc -b`. Add business-specific unauthorized, ownership and state
  tests.
- Update both language guides when the model or developer workflow changes.
