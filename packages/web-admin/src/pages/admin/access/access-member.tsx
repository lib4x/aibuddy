import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";
import { useRbacClient } from "@aibuddy/web-admin/context/admin-clients";

import { Choice, Empty, Field, Modal, Status, useAccessText } from "./access-ui";

export function MemberDetail({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const presentRole = useRolePresentation();
  const { t } = useTranslation("rbac");
  const client = useRbacClient(),
    text = useAccessText();
  const roles = useQuery({ queryKey: ["rbac", "roles"], queryFn: () => client.listRoles() });
  const [permission, setPermission] = useState("");
  const access = useQuery({ queryKey: ["rbac", "user-access", userId], queryFn: () => client.getUserAccess(userId) });
  const catalog = useQuery({ queryKey: ["rbac", "catalog"], queryFn: () => client.listPermissionGroups() });
  const check = useQuery({
    enabled: !!permission,
    queryKey: ["rbac", "check", userId, permission],
    queryFn: () => client.checkPermission(userId, permission),
  });
  return (
    <Modal title={name} description={userId} onClose={onClose}>
      <div className="space-y-6">
        <section>
          <h3 className="mb-3 text-sm font-medium">{text("grantSources")}</h3>
          {access.isLoading || access.error ? (
            <Empty loading={access.isLoading} error={access.error} retry={() => void access.refetch()} />
          ) : (
            access.data?.roles.map((role) => (
              <div
                key={role.id}
                className="border-border/40 flex items-center justify-between gap-3 border-b py-3 text-sm last:border-b-0"
              >
                <div>
                  {
                    presentRole(
                      roles.data?.find((item) => item.id === role.roleId) ?? { id: role.roleId, name: role.roleName },
                    ).name
                  }
                  <p className="text-muted-foreground mt-1 text-xs">
                    {role.ruleName ?? text("manual")} ·{" "}
                    {role.expiresAt ? new Date(role.expiresAt).toLocaleDateString() : text("permanent")}
                  </p>
                </div>
                <Status value={role.reviewStatus === "needs_review" ? "needs_review" : "active"} />
              </div>
            ))
          )}
        </section>
        <section className="space-y-3">
          <h3 className="text-sm font-medium">{text("diagnostic")}</h3>
          <Field label={text("capability")}>
            <Choice
              label={text("capability")}
              value={permission}
              onChange={setPermission}
              options={[
                { value: "", label: text("choosePermission") },
                ...(catalog.data ?? []).flatMap((g) =>
                  g.permissions.map((p) => ({
                    value: p.key,
                    label: `${t(`capability.${p.key.replaceAll(":", "_")}`, p.name)} · ${p.key}`,
                  })),
                ),
              ]}
            />
          </Field>
          {permission &&
            (check.isLoading || check.error ? (
              <Empty loading={check.isLoading} error={check.error} />
            ) : (
              <div className="bg-muted/40 rounded-lg p-4">
                <Status value={check.data?.allowed ? "success" : "failed"} />
                <p className="text-muted-foreground mt-3 text-xs">
                  {check.data?.paths
                    .map(
                      (p) =>
                        `${presentRole(roles.data?.find((item) => item.id === p.roleId) ?? { id: p.roleId, name: p.roleName }).name} / ${p.ruleName ?? text("manual")}`,
                    )
                    .join(" · ") || text("noGrantPath")}
                </p>
              </div>
            ))}
        </section>
      </div>
    </Modal>
  );
}
