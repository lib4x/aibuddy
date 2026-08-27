import { useEffect, useMemo, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  BrainCircuit,
  Library,
  MoreVertical,
  Plus,
  Search,
  SquarePen,
  Trash2,
  TriangleAlert,
  Users,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  PERMISSION_CATEGORIES,
  type Permission,
  type PermissionCategory,
  type PermissionGroupWithPermissions,
} from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@aibuddy/app/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@aibuddy/app/components/ui/dropdown-menu";
import { Input } from "@aibuddy/app/components/ui/input";
import { Label } from "@aibuddy/app/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@aibuddy/app/components/ui/select";
import { cn } from "@aibuddy/app/lib/utils";
import {
  useCreatePermission,
  useCreatePermissionGroup,
  useDeletePermission,
  useDeletePermissionGroup,
  useRbacCatalog,
  useRoles,
  useUpdatePermission,
  useUpdatePermissionGroup,
} from "@aibuddy/web-admin/hooks/use-rbac";

// Per-category icon so group rows mirror the role list's icon square.
const CATEGORY_ICON: Record<PermissionCategory, LucideIcon> = {
  access: Users,
  ai: BrainCircuit,
  ops: Activity,
  content: Library,
};

interface GroupForm {
  id: string;
  name: string;
  route: string;
  category: PermissionCategory;
  description: string;
}
interface PermForm {
  action: string;
  name: string;
  description: string;
}

export function PermissionsTab() {
  const { t } = useTranslation("rbac");
  const catalogQ = useRbacCatalog();
  const rolesQ = useRoles();
  const createGroup = useCreatePermissionGroup();
  const updateGroup = useUpdatePermissionGroup();
  const deleteGroup = useDeletePermissionGroup();
  const createPerm = useCreatePermission();
  const updatePerm = useUpdatePermission();
  const deletePerm = useDeletePermission();

  const catalog = useMemo(() => catalogQ.data ?? [], [catalogQ.data]);
  const roles = rolesQ.data ?? [];
  const usedBy = (key: string) => roles.filter((r) => r.permissionKeys.includes(key)).length;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const group = catalog.find((g) => g.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId && catalog.length > 0) setSelectedId(catalog[0].id);
  }, [catalog, selectedId]);

  // ── dialogs ────────────────────────────────────────────────────────────
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupMode, setGroupMode] = useState<"new" | "edit">("new");
  const [groupForm, setGroupForm] = useState<GroupForm>({
    id: "",
    name: "",
    route: "/admin/",
    category: "access",
    description: "",
  });

  const [permOpen, setPermOpen] = useState(false);
  const [permMode, setPermMode] = useState<"new" | "edit">("new");
  const [permEditKey, setPermEditKey] = useState<string | null>(null);
  const [permForm, setPermForm] = useState<PermForm>({ action: "", name: "", description: "" });

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmMsg, setConfirmMsg] = useState("");
  const [pendingDelete, setPendingDelete] = useState<(() => void) | null>(null);

  function openNewGroup() {
    setGroupMode("new");
    setGroupForm({ id: "", name: "", route: "/admin/", category: "access", description: "" });
    setGroupOpen(true);
  }
  function openEditGroup(g: PermissionGroupWithPermissions) {
    setGroupMode("edit");
    setGroupForm({ id: g.id, name: g.name, route: g.route, category: g.category, description: g.description ?? "" });
    setGroupOpen(true);
  }
  async function submitGroup() {
    const name = groupForm.name.trim();
    const route = groupForm.route.trim();
    if (!name || !route) return;
    if (groupMode === "new") {
      const id = groupForm.id
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "");
      if (!id || catalog.some((g) => g.id === id)) return;
      await createGroup.mutateAsync({
        id,
        name,
        route,
        category: groupForm.category,
        description: groupForm.description,
      });
      setSelectedId(id);
    } else {
      updateGroup.mutate({
        id: groupForm.id,
        data: { name, route, category: groupForm.category, description: groupForm.description },
      });
    }
    setGroupOpen(false);
  }
  function removeGroup(g: PermissionGroupWithPermissions) {
    setConfirmMsg(t("perms.confirmDeleteGroup", { name: g.name, count: g.permissions.length }));
    setPendingDelete(() => () => {
      deleteGroup.mutate(g.id, {
        onSuccess: () => {
          if (selectedId === g.id) setSelectedId(null);
        },
      });
    });
    setConfirmOpen(true);
  }

  function openNewPerm() {
    setPermMode("new");
    setPermEditKey(null);
    setPermForm({ action: "", name: "", description: "" });
    setPermOpen(true);
  }
  function openEditPerm(p: Permission) {
    setPermMode("edit");
    setPermEditKey(p.key);
    setPermForm({ action: p.key.split(":")[1] ?? p.key, name: p.name, description: p.description ?? "" });
    setPermOpen(true);
  }
  async function submitPerm() {
    if (!group) return;
    const name = permForm.name.trim();
    if (!name) return;
    if (permMode === "new") {
      const action = permForm.action
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "");
      if (!action) return;
      await createPerm.mutateAsync({ groupId: group.id, key: action, name, description: permForm.description });
    } else if (permEditKey) {
      updatePerm.mutate({ id: permEditKey, data: { name, description: permForm.description } });
    }
    setPermOpen(false);
  }
  function removePerm(p: Permission) {
    setConfirmMsg(t("perms.confirmDeletePerm", { name: p.name, key: p.key }));
    setPendingDelete(() => () => deletePerm.mutate(p.key));
    setConfirmOpen(true);
  }

  const byCat = PERMISSION_CATEGORIES.map((cat) => ({
    cat,
    groups: catalog.filter(
      (g) =>
        g.category === cat &&
        (!search.trim() ||
          g.name.toLowerCase().includes(search.toLowerCase()) ||
          g.route.toLowerCase().includes(search.toLowerCase()) ||
          g.id.includes(search)),
    ),
  })).filter((x) => x.groups.length > 0);

  return (
    <div className="flex h-full min-h-0">
      {/* ── left: permission groups (routes) ────────────────── */}
      <div className="flex w-[316px] shrink-0 flex-col border-r">
        <div className="flex gap-2 border-b p-3.5">
          <div className="border-input flex h-9 flex-1 items-center gap-2 rounded-md border px-2.5">
            <Search className="text-muted-foreground size-4 shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("perms.search", "Search page / route…")}
              className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </div>
          <Button size="icon" className="size-9" title={t("perms.newGroup", "New group")} onClick={openNewGroup}>
            <Plus className="size-4" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {byCat.map(({ cat, groups }) => (
            <div key={cat} className="mb-1">
              <div className="text-muted-foreground/50 text-2xs px-2 pt-3 pb-1.5 font-mono tracking-[0.14em] uppercase">
                {t(`cat.${cat}`)}
              </div>
              <div className="flex flex-col gap-0.5">
                {groups.map((g) => {
                  const isSel = g.id === selectedId;
                  const CatIcon = CATEGORY_ICON[g.category];
                  return (
                    <div
                      key={g.id}
                      className={cn(
                        "group relative flex items-center rounded-md transition-colors",
                        isSel ? "bg-accent" : "hover:bg-accent/50",
                      )}
                    >
                      <button
                        onClick={() => setSelectedId(g.id)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pr-8 pl-2 text-left"
                      >
                        <div
                          className={cn(
                            "grid size-7 shrink-0 place-items-center rounded-md",
                            isSel ? "bg-primary text-primary-foreground" : "bg-accent text-muted-foreground",
                          )}
                        >
                          <CatIcon className="size-3.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium">{g.name}</span>
                            {g.warn && <TriangleAlert className="size-3 shrink-0 text-amber-600 dark:text-amber-500" />}
                          </div>
                          <div className="text-muted-foreground/70 text-2xs truncate font-mono leading-tight">
                            {g.route}
                          </div>
                        </div>
                        <span className="text-muted-foreground text-2xs shrink-0 tabular-nums">
                          {g.permissions.length}
                        </span>
                      </button>
                      <div
                        className={cn(
                          "absolute right-1 transition-opacity",
                          isSel ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                        )}
                      >
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="text-muted-foreground size-7 hover:bg-transparent"
                            >
                              <MoreVertical className="size-4" />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            <DropdownMenuItem onClick={() => openEditGroup(g)}>
                              <SquarePen className="size-4" />
                              {t("perms.editGroup", "Edit group")}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem variant="destructive" onClick={() => removeGroup(g)}>
                              <Trash2 className="size-4" />
                              {t("perms.deleteGroup", "Delete group")}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── right: functions of selected group ──────────────── */}
      {group ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6">
          <div className="mx-auto max-w-3xl">
            <div className="mb-1.5 flex items-baseline justify-between gap-3">
              <div className="text-base font-semibold">
                {t("perms.sectionTitle", "Permissions")}
                <span className="text-muted-foreground ml-2 text-xs font-normal">{t("perms.sectionHint")}</span>
                <span className="text-muted-foreground/60 ml-2 font-mono text-xs">
                  {t("perms.count", { n: group.permissions.length })}
                </span>
              </div>
              <Button size="sm" className="h-8" onClick={openNewPerm}>
                <Plus className="size-4" />
                {t("perms.addPermission", "New permission")}
              </Button>
            </div>

            <div className="text-muted-foreground bg-muted/50 mt-3 mb-4 rounded-lg border p-2.5 text-xs leading-relaxed">
              {t("perms.note", { example: `${group.id}:read` })}
            </div>

            {group.permissions.length === 0 ? (
              <div className="text-muted-foreground rounded-lg border border-dashed p-7 text-center text-sm">
                {t("perms.emptyFns")}
              </div>
            ) : (
              <div className="space-y-1.5">
                {group.permissions.map((p) => (
                  <div key={p.key} className="flex items-center gap-3.5 rounded-lg border px-3.5 py-2.5">
                    <span className="bg-primary text-primary-foreground shrink-0 rounded-md px-2 py-1 font-mono text-xs">
                      {p.key}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium">{p.name}</div>
                      {p.description && <div className="text-muted-foreground truncate text-xs">{p.description}</div>}
                    </div>
                    <span className="text-muted-foreground text-2xs shrink-0 tabular-nums">
                      {t("perms.usedBy", { count: usedBy(p.key) })}
                    </span>
                    <div className="flex shrink-0 gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground size-8"
                        onClick={() => openEditPerm(p)}
                      >
                        <SquarePen className="size-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="text-muted-foreground hover:text-destructive size-8"
                        onClick={() => removePerm(p)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="text-muted-foreground flex flex-1 items-center justify-center text-sm">{t("perms.empty")}</div>
      )}

      {/* confirm delete dialog */}
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{confirmMsg}</DialogTitle>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)}>
              {t("actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                pendingDelete?.();
                setConfirmOpen(false);
              }}
            >
              {t("actions.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── group dialog (new / edit) ───────────────────────── */}
      <Dialog open={groupOpen} onOpenChange={setGroupOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{groupMode === "new" ? t("dialog.groupTitle") : t("dialog.groupEditTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3.5 py-1">
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("dialog.name")}</Label>
              <Input
                value={groupForm.name}
                onChange={(e) => setGroupForm((f) => ({ ...f, name: e.target.value }))}
                placeholder={t("dialog.groupNamePh")}
              />
            </div>
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("dialog.route")}</Label>
              <Input
                value={groupForm.route}
                onChange={(e) => setGroupForm((f) => ({ ...f, route: e.target.value }))}
                placeholder="/admin/reports"
                className="font-mono text-sm"
              />
            </div>
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("dialog.prefix")}</Label>
              <Input
                value={groupForm.id}
                disabled={groupMode === "edit"}
                onChange={(e) => setGroupForm((f) => ({ ...f, id: e.target.value }))}
                placeholder="reports"
                className="font-mono text-sm"
              />
              <span className="text-muted-foreground/70 text-2xs">
                {groupMode === "edit" ? t("dialog.prefixLocked") : t("dialog.prefixHint")}
              </span>
            </div>
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("dialog.category")}</Label>
              <Select
                value={groupForm.category}
                onValueChange={(v) => setGroupForm((f) => ({ ...f, category: v as PermissionCategory }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PERMISSION_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {t(`cat.${c}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("dialog.desc")}</Label>
              <Input
                value={groupForm.description}
                onChange={(e) => setGroupForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGroupOpen(false)}>
              {t("actions.cancel")}
            </Button>
            <Button onClick={() => void submitGroup()}>
              {groupMode === "new" ? t("actions.create") : t("actions.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── permission dialog (new / edit) ──────────────────── */}
      <Dialog open={permOpen} onOpenChange={setPermOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{permMode === "new" ? t("dialog.permTitle") : t("dialog.permEditTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3.5 py-1">
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("dialog.key")}</Label>
              <div
                className={cn(
                  "border-input focus-within:border-ring flex items-stretch overflow-hidden rounded-md border",
                  permMode === "edit" && "opacity-70",
                )}
              >
                <span className="bg-muted text-muted-foreground border-input flex items-center border-r px-2.5 font-mono text-sm">
                  {group?.id}:
                </span>
                <input
                  value={permForm.action}
                  disabled={permMode === "edit"}
                  onChange={(e) => setPermForm((f) => ({ ...f, action: e.target.value }))}
                  placeholder="read"
                  className="min-w-0 flex-1 bg-transparent px-2.5 py-2 font-mono text-sm outline-none disabled:cursor-not-allowed"
                />
              </div>
              <span className="text-muted-foreground/70 text-2xs">
                {permMode === "edit" ? t("dialog.keyLocked") : t("dialog.keyHint")}
              </span>
            </div>
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("dialog.name")}</Label>
              <Input
                value={permForm.name}
                onChange={(e) => setPermForm((f) => ({ ...f, name: e.target.value }))}
                placeholder={t("dialog.permNamePh")}
              />
            </div>
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("dialog.desc")}</Label>
              <Input
                value={permForm.description}
                onChange={(e) => setPermForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPermOpen(false)}>
              {t("actions.cancel")}
            </Button>
            <Button onClick={() => void submitPerm()}>
              {permMode === "new" ? t("actions.add") : t("actions.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
