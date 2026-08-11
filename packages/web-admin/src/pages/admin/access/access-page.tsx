import { useTranslation } from "react-i18next";

import { ShieldKeyhole } from "@aibuddy/app/components/icons/shield-keyhole";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";

import { PermissionsTab } from "./permissions-tab";
import { RolesTab } from "./roles-tab";

/**
 * "角色与权限" — one admin surface, two internal tabs (Roles / Permissions).
 * Framed like the Knowledge admin console: icon + title header, then an inset
 * `bg-card` rounded panel holding the tabbed master/detail.
 */
export function AccessPage() {
  const { t } = useTranslation("rbac");

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex items-center gap-2.5">
            <ShieldKeyhole className="text-muted-foreground size-4" />
            <h1 className="text-sm font-semibold">{t("title", "Roles & Permissions")}</h1>
          </div>
        }
      />

      <div className="min-h-0 flex-1 px-5 pb-4">
        <div className="bg-card flex h-full flex-col overflow-hidden rounded-xl border shadow-sm">
          <Tabs defaultValue="roles" className="flex min-h-0 flex-1 flex-col gap-0">
            <div className="border-b px-3 py-2">
              <TabsList variant="line">
                <TabsTrigger value="roles">{t("tabs.roles", "Roles")}</TabsTrigger>
                <TabsTrigger value="permissions">{t("tabs.permissions", "Permissions")}</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="roles" className="min-h-0">
              <RolesTab />
            </TabsContent>
            <TabsContent value="permissions" className="min-h-0">
              <PermissionsTab />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
