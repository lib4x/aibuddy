import { useState } from "react";
import { Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { NewRbacRule, RbacRuleView } from "@aibuddy/common";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@aibuddy/app/components/ui/select";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";
import { useOrgs, useCreateRule, useDeleteRule, useRoles, useRules, useUpdateRule } from "@aibuddy/web-admin/hooks/use-rbac";

export function RulesTab() {
  const { t } = useTranslation("rbac");
  const rules = useRules();
  const orgs = useOrgs();
  const roles = useRoles();
  const createRule = useCreateRule();
  const updateRule = useUpdateRule();
  const deleteRule = useDeleteRule();
  const canManage = useAdminAction("rbac.manage");

  const [newOpen, setNewOpen] = useState(false);
  const [formName, setFormName] = useState("");
  const [formOrgId, setFormOrgId] = useState("");
  const [formRoleId, setFormRoleId] = useState("");
  const [formChildren, setFormChildren] = useState(true);
  const [invalid, setInvalid] = useState(false);

  function openCreate() {
    setFormName("");
    setFormOrgId("");
    setFormRoleId("");
    setFormChildren(true);
    setInvalid(false);
    createRule.reset();
    setNewOpen(true);
  }

  async function submitCreate() {
    if (!formName.trim() || !formOrgId || !formRoleId) { setInvalid(true); return; }
    const input: NewRbacRule = { name: formName.trim(), orgId: formOrgId, roleId: formRoleId, includeChildren: formChildren };
    await createRule.mutateAsync(input);
    setNewOpen(false);
  }

  async function toggleEnabled(rule: RbacRuleView) {
    await updateRule.mutateAsync({ id: rule.id, data: { enabled: !rule.enabled } });
  }

  async function confirmDelete(rule: RbacRuleView) {
    if (!window.confirm(t("rules.confirmDelete", { name: rule.name }))) return;
    await deleteRule.mutateAsync(rule.id);
  }

  const ruleList = rules.data ?? [];
  const orgList = orgs.data ?? [];
  const roleList = roles.data ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <p className="text-muted-foreground text-sm">{t("rules.hint")}</p>
        {canManage && (
          <Button size="sm" onClick={openCreate} disabled={orgList.length === 0}>
            <Plus className="mr-1.5 size-3.5" />
            {t("rules.new")}
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {rules.isLoading && <p className="text-muted-foreground text-sm">{t("status.loading")}</p>}
        {rules.isError && <p className="text-destructive text-sm">{t("status.failed")}</p>}
        {!rules.isLoading && ruleList.length === 0 && (
          <div className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-sm">
            <ShieldCheck className="size-8 opacity-30" />
            <p>{t("rules.empty")}</p>
          </div>
        )}
        {ruleList.length > 0 && (
          <div className="divide-y rounded-lg border">
            {ruleList.map((rule) => (
              <div key={rule.id} className="flex items-center gap-3 px-4 py-3">
                <ShieldCheck className="text-muted-foreground size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="truncate font-medium text-sm">{rule.name}</span>
                    {!rule.enabled && (
                      <Badge variant="secondary" className="text-xs">{t("rules.disabled")}</Badge>
                    )}
                  </div>
                  <p className="text-muted-foreground mt-0.5 truncate text-xs">
                    {rule.orgName ?? rule.orgId}
                    {rule.includeChildren && <span className="opacity-60"> {t("rules.andChildren")}</span>}
                    {" → "}
                    {rule.roleName}
                    {rule.grantCount > 0 && (
                      <span className="ml-1.5">· {t("rules.grants", { count: rule.grantCount })}</span>
                    )}
                  </p>
                </div>
                {canManage && (
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={rule.enabled}
                      onCheckedChange={() => toggleEnabled(rule)}
                      disabled={updateRule.isPending}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive hover:text-destructive size-7"
                      onClick={() => confirmDelete(rule)}
                      disabled={deleteRule.isPending}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        {orgList.length === 0 && !rules.isLoading && (
          <p className="text-muted-foreground mt-4 text-center text-xs">{t("rules.noOrgs")}</p>
        )}
      </div>

      <Dialog open={newOpen} onOpenChange={(open) => { if (!open) setNewOpen(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("rules.newTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>{t("rules.name")}</Label>
              <Input
                placeholder={t("rules.namePlaceholder")}
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className={invalid && !formName.trim() ? "border-destructive" : ""}
              />
            </div>
            <div className="space-y-1.5">
              <Label>{t("rules.org")}</Label>
              <Select value={formOrgId} onValueChange={setFormOrgId}>
                <SelectTrigger className={invalid && !formOrgId ? "border-destructive" : ""}>
                  <SelectValue placeholder={t("rules.selectOrg")} />
                </SelectTrigger>
                <SelectContent>
                  {orgList.map((o) => (
                    <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>{t("rules.role")}</Label>
              <Select value={formRoleId} onValueChange={setFormRoleId}>
                <SelectTrigger className={invalid && !formRoleId ? "border-destructive" : ""}>
                  <SelectValue placeholder={t("rules.selectRole")} />
                </SelectTrigger>
                <SelectContent>
                  {roleList.map((r) => (
                    <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-3">
              <Switch checked={formChildren} onCheckedChange={setFormChildren} id="include-children" />
              <Label htmlFor="include-children" className="cursor-pointer">{t("rules.includeChildren")}</Label>
            </div>
            {invalid && <p className="text-destructive text-xs">{t("status.invalid")}</p>}
            {createRule.isError && (
              <p className="text-destructive text-xs">{String(createRule.error as Error)}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>{t("actions.cancel")}</Button>
            <SaveButton
              label={t("actions.create")}
              pending={createRule.isPending}
              onClick={submitCreate}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
