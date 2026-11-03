import { KeyRound } from "lucide-react";
import { Navigate } from "react-router-dom";

import type { ModuleConfig } from "@aibuddy/app";

import { AccessSidebar } from "./layouts/access-sidebar";
import { AuditPage } from "./pages/admin/access/audit-page";
import { ChangesPage } from "./pages/admin/access/changes-page";
import { PeoplePage } from "./pages/admin/access/people-page";
import { PermissionsPage } from "./pages/admin/access/permissions-page";
import { RbacLayout } from "./pages/admin/access/rbac-layout";
import { RolesPage } from "./pages/admin/access/roles-page";
import { RulesPage } from "./pages/admin/access/rules-page";

/**
 * Standalone "用户与权限" module. Registered alongside ADMIN_MODULE; shown in
 * the avatar menu for any user with rbac:read. Desktop never imports this package
 * so the access center is neither routed nor bundled there.
 */
export const ACCESS_MODULE: ModuleConfig = {
  id: "access",
  label: "Permission center",
  icon: KeyRound,
  href: "/admin/access/people",
  pathPrefixes: ["/admin/access", "/admin/orgs"],
  position: "bottom",
  platform: "web",
  hideFromNav: true,
  access: { permissions: ["rbac:read"] },
  Sidebar: AccessSidebar,
  routes: [
    { path: "/admin/access", element: <Navigate to="/admin/access/people" replace /> },
    { path: "/admin/access/overview", element: <Navigate to="/admin/access/people" replace /> },
    {
      path: "/admin/access/people",
      element: (
        <RbacLayout>
          <PeoplePage />
        </RbacLayout>
      ),
    },
    {
      path: "/admin/access/roles",
      element: (
        <RbacLayout>
          <RolesPage />
        </RbacLayout>
      ),
    },
    {
      path: "/admin/access/permissions",
      element: (
        <RbacLayout>
          <PermissionsPage />
        </RbacLayout>
      ),
    },
    {
      path: "/admin/access/rules",
      element: (
        <RbacLayout>
          <RulesPage />
        </RbacLayout>
      ),
    },
    { path: "/admin/access/query", element: <Navigate to="/admin/access/people" replace /> },
    {
      path: "/admin/access/changes",
      element: (
        <RbacLayout>
          <ChangesPage />
        </RbacLayout>
      ),
    },
    {
      path: "/admin/access/audit",
      element: (
        <RbacLayout>
          <AuditPage />
        </RbacLayout>
      ),
    },
    { path: "/admin/orgs", element: <Navigate to="/admin/access/people" replace /> },
  ].map((route) => ({ ...route, access: { permissions: ["rbac:read"] } })),
};
