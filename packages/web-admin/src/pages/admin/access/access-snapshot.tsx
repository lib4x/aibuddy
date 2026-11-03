import { useTranslation } from "react-i18next";

import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";

import { useAccessData, useAccessText } from "./access-ui";

export function AccessSnapshot({ value }: { value: unknown }) {
  const presentRole = useRolePresentation();
  const text = useAccessText(),
    data = useAccessData(),
    { t } = useTranslation("rbac");
  function format(value: unknown, key = ""): React.ReactNode {
    if (value === null || value === undefined) return text("none");
    if (typeof value === "boolean") return text(value ? "yes" : "no");
    if (Array.isArray(value))
      return value.length ? (
        <div className="space-y-2">
          {value.map((item, index) => (
            <div key={index}>{format(item, key)}</div>
          ))}
        </div>
      ) : (
        text("none")
      );
    if (typeof value === "object")
      return (
        <dl className="space-y-3">
          {Object.entries(value).map(([field, item]) => (
            <div key={field} className="grid grid-cols-[110px_minmax(0,1fr)] gap-3">
              <dt className="text-muted-foreground">{t(`studio.fields.${field}`, field)}</dt>
              <dd className="min-w-0 break-words">{format(item, field)}</dd>
            </div>
          ))}
        </dl>
      );
    const str = String(value);
    if (key === "roleId") return presentRole(data.roles.data?.find((r) => r.id === str) ?? { id: str, name: str }).name;
    if (key === "orgId" || key === "orgIds" || key === "parentId")
      return data.orgs.data?.find((o) => o.id === str)?.name ?? str;
    if (key === "userId" || key === "userIds" || key === "excludedUserIds" || key === "grantedBy")
      return data.directory.data?.users.find((u) => u.id === str)?.name ?? str;
    if (key === "permissionId" || key === "permissionIds") return t(`capability.${str.replaceAll(":", "_")}`, str);
    if (key === "ruleId") return data.rules.data?.find((r) => r.id === str)?.name ?? str;
    if (key === "source") return text(str);
    if (key === "reviewStatus") return text(`status.${str === "ok" ? "active" : str}`);
    if (key.endsWith("At") && Number.isFinite(new Date(str).getTime())) return new Date(str).toLocaleString();
    if (key === "type") return t(`changeItemType.${str}`, str);
    if (key === "status") return text(`status.${str}`);
    return str;
  }
  return <div className="bg-muted/35 rounded-lg p-4 text-xs leading-relaxed">{format(value)}</div>;
}
