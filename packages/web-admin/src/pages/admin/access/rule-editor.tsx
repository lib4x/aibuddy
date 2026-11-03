import { ArrowRight, ShieldCheck, Workflow } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { RbacDirectory, RbacOrg, RbacRole, RbacRulePreview } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Checkbox } from "@aibuddy/app/components/ui/checkbox";
import { Input } from "@aibuddy/app/components/ui/input";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";

import { Choice, Field, useAccessText } from "./access-ui";
import { OrganizationPicker } from "./organization-picker";
import { getOrganizationPath } from "./people-model";
import { RuleMemberExclusions } from "./rule-member-exclusions";

export interface RuleForm {
  id?: string;
  name: string;
  orgId: string;
  roleId: string;
  includeChildren: boolean;
  enabled: boolean;
  excludedUserIds: string[];
}
type RuleContext = { orgs: RbacOrg[]; roles: RbacRole[]; users: RbacDirectory["users"] };
export function RuleEditor({
  form,
  patch,
  orgs,
  roles,
  users,
  disabled,
}: RuleContext & { form: RuleForm; patch: (value: Partial<RuleForm>) => void; disabled: boolean }) {
  const text = useAccessText(),
    presentRole = useRolePresentation();
  return (
    <fieldset disabled={disabled} className="space-y-5">
      <Field label={text("ruleName")}>
        <Input
          maxLength={120}
          value={form.name}
          placeholder={text("assignment.namePlaceholder")}
          onChange={(event) => patch({ name: event.target.value })}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={text("assignment.scope")}>
          <OrganizationPicker
            orgs={orgs}
            value={form.orgId}
            disabled={disabled}
            onChange={(orgId) => patch({ orgId })}
            label={text("assignment.scope")}
          />
        </Field>
        <Field label={text("assignment.role")}>
          <Choice
            value={form.roleId}
            onChange={(roleId) => patch({ roleId })}
            label={text("assignment.role")}
            options={roles.map((role) => ({ value: role.id, label: presentRole(role).name }))}
          />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-xs">
        <Checkbox
          checked={form.includeChildren}
          onCheckedChange={(checked) => patch({ includeChildren: checked === true })}
        />
        {text("assignment.includeChildren")}
      </label>
      <label className="flex items-center gap-2 text-xs">
        <Checkbox checked={form.enabled} onCheckedChange={(checked) => patch({ enabled: checked === true })} />
        {text("assignment.enable")}
      </label>
      <RuleMemberExclusions
        users={users}
        orgs={orgs}
        value={form.excludedUserIds}
        disabled={disabled}
        onChange={(excludedUserIds) => patch({ excludedUserIds })}
      />
      <p className="text-muted-foreground bg-muted/40 flex items-start gap-2 rounded-md p-3 text-xs leading-relaxed">
        <Workflow className="mt-0.5 size-4 shrink-0" />
        {text("assignment.sourceHelp")}
      </p>
    </fieldset>
  );
}
export function RuleImpact({
  form,
  impact,
  orgs,
  roles,
  users,
}: RuleContext & { form: RuleForm; impact: RbacRulePreview }) {
  const text = useAccessText(),
    presentRole = useRolePresentation(),
    { t } = useTranslation("rbac");
  const assigned = roles.find((role) => role.id === form.roleId);
  const groups = [
    { key: "added", ids: impact.addedUserIds },
    { key: "removed", ids: impact.removedUserIds },
    { key: "retained", ids: impact.retainedUserIds },
  ];
  return (
    <div className="space-y-5" aria-live="polite">
      <div className="bg-muted/40 space-y-4 rounded-md p-4">
        <div>
          <h3 className="text-sm font-semibold">
            {text(form.enabled ? "assignment.willUpdate" : "assignment.willDisable")}
          </h3>
          <p className="text-muted-foreground mt-2 flex flex-wrap items-center gap-2 text-xs">
            {getOrganizationPath(orgs, form.orgId)}
            <ArrowRight className="size-3.5" />
            {assigned ? presentRole(assigned).name : form.roleId}
            {form.includeChildren && ` · ${text("includeChildren")}`}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-3">
          {groups.map((group) => (
            <div key={group.key}>
              <p className="text-muted-foreground text-[11px]">{text(`assignment.${group.key}`)}</p>
              <p className="mt-2 text-2xl font-semibold tabular-nums">{group.ids.length}</p>
            </div>
          ))}
        </div>
      </div>
      {groups
        .slice(0, 2)
        .filter((group) => group.ids.length)
        .map((group) => (
          <section key={group.key}>
            <h3 className="mb-3 text-xs font-medium">
              {text(group.key === "added" ? "assignment.addedPeople" : "assignment.removedPeople")}
            </h3>
            <div className="flex flex-wrap gap-2">
              {group.ids.map((id) => (
                <Badge key={id} variant="secondary" className="gap-2">
                  {users.find((user) => user.id === id)?.name ?? id}
                  {group.key === "removed" && impact.retainedUserIds.includes(id) && (
                    <ShieldCheck className="size-3.5" aria-label={text("assignment.retainedBadge")} />
                  )}
                </Badge>
              ))}
            </div>
          </section>
        ))}
      {!impact.addedUserIds.length && !impact.removedUserIds.length && (
        <p className="text-muted-foreground text-xs">{text("assignment.noChanges")}</p>
      )}
      {impact.memberChanges.length > 0 && (
        <section>
          <h3 className="mb-3 text-xs font-medium">{text("assignment.accessChanges")}</h3>
          <div className="space-y-2">
            {impact.memberChanges.map((change) => (
              <div key={change.userId} className="bg-muted/30 rounded-md p-3 text-xs">
                <strong className="font-medium">
                  {users.find((user) => user.id === change.userId)?.name ?? change.userId}
                </strong>
                {!change.addedPermissionIds.length && !change.removedPermissionIds.length ? (
                  <p className="text-muted-foreground mt-2 flex items-center gap-1.5">
                    <ShieldCheck className="size-3.5" />
                    {text("assignment.accessUnchanged")}
                  </p>
                ) : (
                  [
                    { ids: change.addedPermissionIds, key: "addedCapabilities" },
                    { ids: change.removedPermissionIds, key: "removedCapabilities" },
                  ]
                    .filter((group) => group.ids.length)
                    .map((group) => (
                      <div className="mt-2 space-y-2" key={group.key}>
                        <p className="text-muted-foreground">
                          {text(`assignment.${group.key}`, { count: group.ids.length })}
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {group.ids.map((key) => (
                            <Badge key={key} variant="secondary">
                              {t(`capability.${key.replaceAll(":", "_")}`, key)}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    ))
                )}
              </div>
            ))}
          </div>
        </section>
      )}
      <p className="text-muted-foreground bg-muted/40 flex items-start gap-2 rounded-md p-3 text-xs leading-relaxed">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" />
        {text("assignment.sourceHelp")}
      </p>
    </div>
  );
}
