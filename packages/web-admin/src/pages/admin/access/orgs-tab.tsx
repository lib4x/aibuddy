import { useState } from "react";
import { Building2, Plus, SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { NewOrg, OrgUpdate, RbacOrg } from "@aibuddy/common";
import { newOrgSchema } from "@aibuddy/common";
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
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";
import { useCreateOrg, useDeleteOrg, useOrgs, useUpdateOrg } from "@aibuddy/web-admin/hooks/use-rbac";

interface OrgDialogState {
  mode: "create" | "edit";
  org?: RbacOrg;
}

export function OrgsTab() {
  const { t } = useTranslation("rbac");
  const orgs = useOrgs();
  const createOrg = useCreateOrg();
  const updateOrg = useUpdateOrg();
  const deleteOrg = useDeleteOrg();
  const canManage = useAdminAction("rbac.manage");

  const [dialog, setDialog] = useState<OrgDialogState | null>(null);
  const [formId, setFormId] = useState("");
  const [formName, setFormName] = useState("");
  const [formParentId, setFormParentId] = useState<string>("");
  const [invalid, setInvalid] = useState(false);

  function openCreate() {
    setFormId("");
    setFormName("");
    setFormParentId("");
    setInvalid(false);
    createOrg.reset();
    setDialog({ mode: "create" });
  }

  function openEdit(org: RbacOrg) {
    setFormId(org.id);
    setFormName(org.name);
    setFormParentId(org.parentId ?? "");
    setInvalid(false);
    updateOrg.reset();
    setDialog({ mode: "edit", org });
  }

  function closeDialog() {
    setDialog(null);
    createOrg.reset();
    updateOrg.reset();
  }

  async function submitCreate() {
    const input: NewOrg = { id: formId.trim(), name: formName.trim(), parentId: formParentId || null };
    if (!newOrgSchema.safeParse(input).success) { setInvalid(true); return; }
    setInvalid(false);
    await createOrg.mutateAsync(input);
    closeDialog();
  }

  async function submitEdit() {
    if (!dialog?.org) return;
    const patch: OrgUpdate = {};
    if (formName.trim() && formName.trim() !== dialog.org.name) patch.name = formName.trim();
    const newParent = formParentId || null;
    if (newParent !== dialog.org.parentId) patch.parentId = newParent;
    if (!formName.trim()) { setInvalid(true); return; }
    await updateOrg.mutateAsync({ id: dialog.org.id, data: patch });
    closeDialog();
  }

  async function confirmDelete(org: RbacOrg) {
    if (!window.confirm(t("orgs.confirmDelete", { name: org.name }))) return;
    await deleteOrg.mutateAsync(org.id);
  }

  const orgList = orgs.data ?? [];
  const parentOptions = orgList.filter((o) => dialog?.org ? o.id !== dialog.org.id : true);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <p className="text-muted-foreground text-sm">{t("orgs.hint")}</p>
        {canManage && (
          <Button size="sm" onClick={openCreate}>
            <Plus className="mr-1.5 size-3.5" />
            {t("orgs.new")}
          </Button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {orgs.isLoading && <p className="text-muted-foreground text-sm">{t("status.loading")}</p>}
        {orgs.isError && <p className="text-destructive text-sm">{t("status.failed")}</p>}
        {!orgs.isLoading && orgList.length === 0 && (
          <div className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-sm">
            <Building2 className="size-8 opacity-30" />
            <p>{t("orgs.empty")}</p>
          </div>
        )}
        {orgList.length > 0 && (
          <div className="divide-y rounded-lg border">
            {orgList.map((org) => {
              const parent = orgList.find((o) => o.id === org.parentId);
              return (
                <div key={org.id} className="flex items-center gap-3 px-4 py-3">
                  <Building2 className="text-muted-foreground size-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium text-sm">{org.name}</span>
                      <code className="text-muted-foreground rounded bg-muted px-1 py-0.5 text-xs">{org.id}</code>
                    </div>
                    {parent && (
                      <p className="text-muted-foreground mt-0.5 truncate text-xs">
                        {t("orgs.parent")}: {parent.name}
                      </p>
                    )}
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1">
                      <Button variant="ghost" size="icon" className="size-7" onClick={() => openEdit(org)}>
                        <SquarePen className="size-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-destructive hover:text-destructive size-7"
                        onClick={() => confirmDelete(org)}
                        disabled={deleteOrg.isPending}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={Boolean(dialog)} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {dialog?.mode === "edit" ? t("orgs.editTitle") : t("orgs.newTitle")}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            {dialog?.mode === "create" && (
              <div className="space-y-1.5">
                <Label>{t("orgs.id")}</Label>
                <Input
                  placeholder={t("orgs.idPlaceholder")}
                  value={formId}
                  onChange={(e) => setFormId(e.target.value)}
                  className={invalid && !formId.trim() ? "border-destructive" : ""}
                />
                <p className="text-muted-foreground text-xs">{t("orgs.idHint")}</p>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>{t("orgs.name")}</Label>
              <Input
                placeholder={t("orgs.namePlaceholder")}
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className={invalid && !formName.trim() ? "border-destructive" : ""}
              />
            </div>
            {parentOptions.length > 0 && (
              <div className="space-y-1.5">
                <Label>{t("orgs.parentId")}</Label>
                <Select value={formParentId} onValueChange={setFormParentId}>
                  <SelectTrigger>
                    <SelectValue placeholder={t("orgs.noParent")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">{t("orgs.noParent")}</SelectItem>
                    {parentOptions.map((o) => (
                      <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {invalid && (
              <p className="text-destructive text-xs">{t("status.invalid")}</p>
            )}
            {(createOrg.isError || updateOrg.isError) && (
              <p className="text-destructive text-xs">{String((createOrg.error ?? updateOrg.error) as Error)}</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeDialog}>{t("actions.cancel")}</Button>
            <SaveButton
              label={dialog?.mode === "edit" ? t("actions.save") : t("actions.create")}
              pending={createOrg.isPending || updateOrg.isPending}
              onClick={dialog?.mode === "edit" ? submitEdit : submitCreate}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
