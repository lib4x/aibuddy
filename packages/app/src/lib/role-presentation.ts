import type { RbacRole, RbacRoleTranslation } from "@aibuddy/common";

export type RolePresentationSource = Pick<RbacRole, "id" | "name"> &
  Partial<Pick<RbacRole, "purpose" | "description" | "isSystem" | "translations">>;
export interface RolePresentation {
  name: string;
  purpose: string;
  description: string;
}

/** Display metadata only. Authorization and selection always use the immutable role id. */
export function computeRolePresentation(
  role: RolePresentationSource,
  language: string,
  systemTranslation?: RbacRoleTranslation,
): RolePresentation {
  const locale = language.toLowerCase().split(/[-_]/)[0];
  const translated = role.isSystem
    ? systemTranslation
    : locale === "en" || locale === "zh"
      ? role.translations?.[locale]
      : undefined;
  return {
    name: translated?.name?.trim() || role.name?.trim() || role.id,
    purpose: translated?.purpose?.trim() || role.purpose || "",
    description: translated?.description?.trim() || role.description || "",
  };
}
