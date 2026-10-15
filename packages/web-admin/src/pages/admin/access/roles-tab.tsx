import { useEffect, useState } from "react";
import { Copy, Plus, Save, ShieldCheck, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { newRoleSchema, roleUpdateSchema, type PermissionGroupWithPermissions, type Role } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { useHasAnyPermission } from "@aibuddy/app/hooks/use-auth";
import { cn } from "@aibuddy/app/lib/utils";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";
import {
  useCreateRole,
  useDeleteRole,
  useRbacCatalog,
  useRoles,
  useUpdateRole,
} from "@aibuddy/web-admin/hooks/use-rbac";

import { RoleAccessPreview } from "./permission-bindings";
import { RoleMembers } from "./role-members";
import { RolePermissions } from "./role-permissions";

interface Draft {
  name: string;
  description: string;
  permissionIds: string[];
}
function fromRole(role: Role): Draft {
  return {
    name: role.name,
    description: role.description,
    permissionIds: role.permissionIds,
  };
}

export function RolesTab({ onDirtyChange }: { onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation("rbac");
  const roles = useRoles();
  const catalog = useRbacCatalog();
  const create = useCreateRole();
  const canManage = useAdminAction("rbac.manage");
  const [selected, setSelected] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [dirty, setDirty] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDisplay, setNewDisplay] = useState("");
  const [newKeys, setNewKeys] = useState<string[]>([]);
  const [invalid, setInvalid] = useState(false);
  const role = roles.data?.find((r) => r.id === selected) ?? roles.data?.[0];
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const leave = () => !dirty || window.confirm(t("roles.discardConfirm"));
  function openCreate(copy?: Role) {
    if (!leave()) return;
    setNewName("");
    setNewDisplay(copy ? t("roles.copyName", { name: copy.name }) : "");
    setNewKeys(copy?.permissionIds ?? []);
    setInvalid(false);
    create.reset();
    setNewOpen(true);
  }
  function submit() {
    if (create.isPending) return;
    const parsed = newRoleSchema.safeParse({
      name: newName.trim(),
      displayName: newDisplay.trim(),
      permissionKeys: newKeys,
    });
    if (!parsed.success) {
      setInvalid(true);
      return;
    }
    create.mutate(parsed.data, {
      onSuccess: (created) => {
        setDirty(false);
        setSelected(created.id);
        setNewOpen(false);
      },
    });
  }
  if (roles.isPending || catalog.isPending)
    return (
      <p role="status" className="p-6">
        {t("status.loading")}
      </p>
    );
  if (roles.isError || catalog.isError)
    return (
      <div role="alert" className="p-6">
        {t("status.failed")}{" "}
        <Button
          onClick={() => {
            void roles.refetch();
            void catalog.refetch();
          }}
        >
          {t("actions.retry")}
        </Button>
      </div>
    );
  const shown = roles.data.filter((r) =>
    [r.name, r.id].join(" ").toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <aside className="flex max-h-60 shrink-0 flex-col border-b md:max-h-none md:w-64 md:border-r md:border-b-0">
        <div className="flex gap-2 border-b p-3">
          <Input
            aria-label={t("roles.search")}
            placeholder={t("roles.search")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {canManage && (
            <Button size="icon" aria-label={t("roles.new")} onClick={() => openCreate()}>
              <Plus className="size-4" />
            </Button>
          )}
        </div>
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
          {shown.length === 0 && <p className="text-muted-foreground p-4 text-sm">{t("status.noResults")}</p>}
          {shown.map((r) => (
            <button
              key={r.id}
              onClick={() => {
                if (r.id !== role?.id && leave()) {
                  setDirty(false);
                  setSelected(r.id);
                }
              }}
              className={cn("hover:bg-accent w-full rounded-md p-3 text-left", role?.id === r.id && "bg-accent")}
              aria-pressed={role?.id === r.id}
            >
              <span className="flex items-center justify-between gap-2 text-sm font-medium">
                {r.name}
                {r.isSystem && <ShieldCheck className="size-4 shrink-0" />}
              </span>
              <span className="text-muted-foreground mt-1 block text-xs">
                {t("roles.listMeta", { permissions: r.permissionIds.length, members: r.userCount })}
              </span>
            </button>
          ))}
        </div>
      </aside>
      {role ? (
        <RoleEditor
          key={role.id}
          role={role}
          catalog={catalog.data}
          onDirtyChange={setDirty}
          onDuplicate={() => openCreate(role)}
          onDeleted={() => {
            setSelected(null);
            setDirty(false);
          }}
        />
      ) : (
        <p className="p-6">{t("roles.empty")}</p>
      )}
      <Dialog
        open={newOpen}
        onOpenChange={(open) => {
          if (!create.isPending) setNewOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("roles.new")}</DialogTitle>
            <DialogDescription>{t("roles.keyHint")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-role-name">{t("roles.newRoleName")}</Label>
              <Input
                id="new-role-name"
                disabled={create.isPending}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <p className="text-muted-foreground text-xs">{t("roles.keyHint")}</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-role-display">{t("roles.displayName")}</Label>
              <Input
                id="new-role-display"
                disabled={create.isPending}
                value={newDisplay}
                onChange={(e) => setNewDisplay(e.target.value)}
              />
            </div>
            {(invalid || create.isError) && (
              <p role="alert" className="text-destructive text-sm">
                {create.error?.message ?? t("status.invalid")}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={create.isPending} onClick={() => setNewOpen(false)}>
              {t("actions.cancel")}
            </Button>
            <SaveButton pending={create.isPending} label={t("actions.create")} onClick={submit} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RoleEditor({
  role,
  catalog,
  onDirtyChange,
  onDuplicate,
  onDeleted,
}: {
  role: Role;
  catalog: PermissionGroupWithPermissions[];
  onDirtyChange: (dirty: boolean) => void;
  onDuplicate: () => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation("rbac");
  const canManage = useAdminAction("rbac.manage");
  const canViewMembers = useHasAnyPermission(["users:read"]);
  const update = useUpdateRole();
  const remove = useDeleteRole();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tab, setTab] = useState<"permissions" | "members" | "preview">("permissions");
  const [confirmSave, setConfirmSave] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const form = draft ?? fromRole(role);
  const added = form.permissionIds.filter((key) => !role.permissionIds.includes(key));
  const removed = role.permissionIds.filter((key) => !form.permissionIds.includes(key));
  const dirty =
    form.name !== role.name ||
    form.description !== role.description ||
    added.length > 0 ||
    removed.length > 0;
  const editable = canManage && !role.isSystem;
  const busy = update.isPending || remove.isPending;
  useEffect(() => {
    onDirtyChange(dirty || busy);
    return () => onDirtyChange(false);
  }, [dirty, busy, onDirtyChange]);
  function save() {
    const parsed = roleUpdateSchema.safeParse({ displayName: form.name.trim(), description: form.description, permissionKeys: form.permissionIds });
    if (!parsed.success) {
      setInvalid(true);
      return;
    }
    update.mutate(
      { id: role.id, data: parsed.data },
      {
        onSuccess: () => {
          setDraft(null);
          setInvalid(false);
          setConfirmSave(false);
        },
      },
    );
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="space-y-3 border-b p-4 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              {role.name}
              <span className="text-muted-foreground ml-3 text-xs font-normal">
                {t(role.isSystem ? "roles.builtin" : "roles.custom")}
              </span>
            </h2>
            <p className="text-muted-foreground mt-1 text-sm">{t("roles.usersUsing", { count: role.userCount })}</p>
          </div>
          {canManage && (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={busy} onClick={onDuplicate}>
                <Copy className="size-4" />
                {t("roles.duplicate")}
              </Button>
              {!role.isSystem && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("roles.delete")}
                  disabled={busy || role.userCount > 0}
                  title={t("roles.deleteHint")}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 className="size-4" />
                </Button>
              )}
            </div>
          )}
        </div>
        {role.isSystem && (
          <p className="text-muted-foreground bg-muted rounded-md p-3 text-sm">
            {t(role.id === "admin" ? "roles.adminProtected" : "roles.builtinProtected")}
          </p>
        )}
        <div className="flex gap-2">
          <Button
            variant={tab === "permissions" ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setTab("permissions")}
          >
            {t("roles.permsTitle")}
          </Button>
          <Button variant={tab === "preview" ? "secondary" : "ghost"} size="sm" onClick={() => setTab("preview")}>
            {t("bindings.viewPreview")}
          </Button>
          {canViewMembers && (
            <Button variant={tab === "members" ? "secondary" : "ghost"} size="sm" onClick={() => setTab("members")}>
              {t("roles.members")}
            </Button>
          )}
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-4xl space-y-6">
          {tab === "preview" ? (
            <RoleAccessPreview keys={form.permissionIds} admin={role.id === "admin"} />
          ) : tab === "members" ? (
            <RoleMembers role={role} />
          ) : (
            <>
              <fieldset disabled={!editable || busy} className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="role-display">{t("roles.displayName")}</Label>
                  <Input
                    id="role-display"
                    value={form.name}
                    onChange={(e) => setDraft({ ...form, name: e.target.value })}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="role-description">{t("roles.description")}</Label>
                  <Input
                    id="role-description"
                    value={form.description}
                    onChange={(e) => setDraft({ ...form, description: e.target.value })}
                  />
                </div>
              </fieldset>
              <RolePermissions
                catalog={catalog}
                keys={form.permissionIds}
                disabled={!editable || busy}
                onChange={(permissionIds) => setDraft({ ...form, permissionIds })}
              />
            </>
          )}
        </div>
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-6">
        <div className="min-w-0 text-xs" aria-live="polite">
          {invalid || update.isError || remove.isError ? (
            <p role="alert" className="text-destructive">
              {update.error?.message ?? remove.error?.message ?? t("status.invalid")}
            </p>
          ) : (
            <p className="text-muted-foreground">
              {dirty
                ? t("roles.changeSummary", { added: added.length, removed: removed.length, count: role.userCount })
                : t(update.isSuccess ? "status.saved" : "roles.effectiveNote")}
            </p>
          )}
          {dirty && (
            <details className="mt-1">
              <summary className="cursor-pointer">{t("roles.viewChanges")}</summary>
              <p className="mt-1 break-words">
                {[
                  ...added.map((key) => "+ " + t(`capability.${key.replaceAll(":", "_")}`, key)),
                  ...removed.map((key) => "− " + t(`capability.${key.replaceAll(":", "_")}`, key)),
                ].join(" · ") || t("roles.basicInfo")}
              </p>
            </details>
          )}
        </div>
        {editable && (
          <div className="ml-auto flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!dirty || busy}
              onClick={() => {
                setDraft(null);
                setInvalid(false);
                update.reset();
              }}
            >
              {t("roles.revert")}
            </Button>
            <SaveButton
              size="sm"
              icon={Save}
              pending={update.isPending}
              disabled={!dirty || busy}
              label={t("roles.save")}
              onClick={() => setConfirmSave(true)}
            />
          </div>
        )}
      </footer>
      <Dialog
        open={confirmSave}
        onOpenChange={(open) => {
          if (!busy) setConfirmSave(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("bindings.review")}</DialogTitle>
            <DialogDescription>{t("bindings.reviewImpact", { count: role.userCount })}</DialogDescription>
          </DialogHeader>
          <div className="max-h-72 space-y-1 overflow-y-auto text-sm">
            {added.map((key) => (
              <p key={key}>+ {t(`capability.${key.replaceAll(":", "_")}`, key)}</p>
            ))}
            {removed.map((key) => (
              <p key={key}>− {t(`capability.${key.replaceAll(":", "_")}`, key)}</p>
            ))}
            {!added.length && !removed.length && <p>{t("roles.basicInfo")}</p>}
          </div>
          {update.isError && (
            <p className="text-destructive text-sm" role="alert">
              {update.error.message}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirmSave(false)}>
              {t("actions.cancel")}
            </Button>
            <SaveButton label={t("bindings.confirmSave")} pending={update.isPending} disabled={busy} onClick={save} />
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog
        open={confirmDelete}
        onOpenChange={(open) => {
          if (!busy) setConfirmDelete(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("roles.confirmDelete", { name: role.name })}</DialogTitle>
            <DialogDescription>{t("roles.deleteHint")}</DialogDescription>
          </DialogHeader>
          {remove.isError && (
            <p role="alert" className="text-destructive">
              {remove.error.message}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setConfirmDelete(false)}>
              {t("actions.cancel")}
            </Button>
            <SaveButton
              pending={remove.isPending}
              label={t("actions.delete")}
              onClick={() => remove.mutate(role.id, { onSuccess: onDeleted })}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
