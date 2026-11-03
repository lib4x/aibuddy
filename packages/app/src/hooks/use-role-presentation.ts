import { useTranslation } from "react-i18next";

import { computeRolePresentation, type RolePresentationSource } from "@/lib/role-presentation";

export function useRolePresentation() {
  const { t, i18n } = useTranslation("rbac");
  return (role: RolePresentationSource) => {
    const builtin = role.isSystem && ["admin", "user", "guest"].includes(role.id);
    const translation = builtin
      ? {
          name: t(`systemRoles.${role.id}.name`, role.name),
          purpose: t(`systemRoles.${role.id}.purpose`, role.purpose ?? ""),
          description: t(`systemRoles.${role.id}.description`, role.description ?? ""),
        }
      : undefined;
    return computeRolePresentation(role, i18n.resolvedLanguage ?? i18n.language, translation);
  };
}
