import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Copy, MoreVertical, Plus, Search, Trash2, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import { PERMISSION_CATEGORIES, type Role } from "@aibuddy/common";
import { Button } from "@aibuddy/app/components/ui/button";
import { Checkbox } from "@aibuddy/app/components/ui/checkbox";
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
import { cn } from "@aibuddy/app/lib/utils";
import {
  useCreateRole,
  useDeleteRole,
  useRbacCatalog,
  useRoles,
  useUpdateRole,
} from "@aibuddy/web-admin/hooks/use-rbac";

interface Draft {
  displayName: string;
  level: number;
  description: string;
  keys: Set<string>;
}

const levelGlyph = (level: number) => (level >= 100 ? "★" : level >= 20 ? "◑" : "○");

function fromRole(r: Role): Draft {
  return {
    displayName: r.displayName,
    level: r.level,
    description: r.description ?? "",
    keys: new Set(r.permissionKeys),
  };
}

export function RolesTab() {
  const { t } = useTranslation("rbac");
  const rolesQ = useRoles();
  const catalogQ = useRbacCatalog();
  const updateRole = useUpdateRole();
  const createRole = useCreateRole();
  const deleteRole = useDeleteRole();

  const roles = useMemo(() => rolesQ.data ?? [], [rolesQ.data]);
  const catalog = catalogQ.data ?? [];
  const totalPages = catalog.length;

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDisplay, setNewDisplay] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmMsg, setConfirmMsg] = useState("");
  const [pendingDelete, setPendingDelete] = useState<(() => void) | null>(null);

  const role = roles.find((r) => r.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId && roles.length > 0) {
      setSelectedId(roles[0].id);
      setDraft(fromRole(roles[0]));
    }
  }, [roles, selectedId]);

  function select(id: string) {
    const r = roles.find((x) => x.id === id);
    if (!r) return;
    setSelectedId(id);
    setDraft(fromRole(r));
    setExpanded(new Set());
  }

  const dirty = useMemo(() => {
    if (!role || !draft) return false;
    return (
      draft.displayName !== role.displayName ||
      draft.level !== role.level ||
      (draft.description ?? "") !== (role.description ?? "") ||
      draft.keys.size !== role.permissionKeys.length ||
      [...draft.keys].some((k) => !role.permissionKeys.includes(k))
    );
  }, [role, draft]);

  const grantedCount = draft?.keys.size ?? 0;
  const pagesCovered = draft ? catalog.filter((g) => g.permissions.some((p) => draft.keys.has(p.key))).length : 0;

  const byCat = PERMISSION_CATEGORIES.map((cat) => ({
    cat,
    groups: catalog.filter((g) => g.category === cat),
  })).filter((x) => x.groups.length > 0);

  function patchDraft(fn: (d: Draft) => Draft) {
    setDraft((prev) => (prev ? fn(prev) : prev));
  }
  function toggleGroup(keys: string[]) {
    patchDraft((d) => {
      const next = new Set(d.keys);
      const allOn = keys.every((k) => next.has(k));
      keys.forEach((k) => (allOn ? next.delete(k) : next.add(k)));
      return { ...d, keys: next };
    });
  }
  function toggleKey(key: string) {
    patchDraft((d) => {
      const next = new Set(d.keys);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return { ...d, keys: next };
    });
  }
  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function save() {
    if (!role || !draft) return;
    updateRole.mutate({
      id: role.id,
      data: {
        displayName: draft.displayName,
        level: draft.level,
        description: draft.description,
        permissionKeys: [...draft.keys],
      },
    });
  }
  async function duplicate(r: Role) {
    const created = await createRole.mutateAsync({
      name: `${r.name}-copy`,
      displayName: t("roles.copyName", { name: r.displayName }),
      description: r.description ?? undefined,
      level: r.level,
      permissionKeys: r.permissionKeys,
    });
    select(created.id);
  }
  function remove(r: Role) {
    if (r.isBuiltin) return;
    setConfirmMsg(t("roles.confirmDelete", { name: r.displayName }));
    setPendingDelete(() => () => {
      deleteRole.mutate(r.id, {
        onSuccess: () => {
          if (selectedId === r.id) setSelectedId(null);
        },
      });
    });
    setConfirmOpen(true);
  }
  async function createNew() {
    if (!newName.trim() || !newDisplay.trim()) return;
    const created = await createRole.mutateAsync({ name: newName.trim(), displayName: newDisplay.trim() });
    setNewOpen(false);
    setNewName("");
    setNewDisplay("");
    select(created.id);
  }

  const shownRoles = roles.filter(
    (r) => !search.trim() || r.displayName.toLowerCase().includes(search.toLowerCase()) || r.name.includes(search),
  );

  return (
    <div className="flex h-full min-h-0">
      {/* ── left: role list ─────────────────────────────── */}
      <div className="flex w-[316px] shrink-0 flex-col border-r">
        <div className="flex gap-2 border-b p-3.5">
          <div className="border-input flex h-9 flex-1 items-center gap-2 rounded-md border px-2.5">
            <Search className="text-muted-foreground size-4 shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("roles.search", "Search roles…")}
              className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </div>
          <Button size="icon" className="size-9" title={t("roles.new", "New role")} onClick={() => setNewOpen(true)}>
            <Plus className="size-4" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto p-2">
          {shownRoles.map((r) => {
            const isSel = r.id === selectedId;
            const keys = isSel && draft ? draft.keys : new Set(r.permissionKeys);
            const meta =
              keys.size === 0
                ? t("roles.metaNone")
                : keys.size >= catalog.reduce((n, g) => n + g.permissions.length, 0) && catalog.length > 0
                  ? t("roles.metaAll", { total: totalPages })
                  : t("roles.metaSome", {
                      n: keys.size,
                      pages: catalog.filter((g) => g.permissions.some((p) => keys.has(p.key))).length,
                    });
            const users = r.userCount >= 1000 ? `${(r.userCount / 1000).toFixed(1)}k` : r.userCount;
            return (
              <div
                key={r.id}
                className={cn(
                  "group relative flex items-center rounded-md transition-colors",
                  isSel ? "bg-accent" : "hover:bg-accent/50",
                )}
              >
                <button
                  onClick={() => select(r.id)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 py-1.5 pr-8 pl-2 text-left"
                >
                  <div
                    className={cn(
                      "grid size-7 shrink-0 place-items-center rounded-md text-xs",
                      isSel ? "bg-primary text-primary-foreground" : "bg-accent text-muted-foreground",
                    )}
                  >
                    {levelGlyph(r.level)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-medium">{r.displayName}</span>
                      <span className="text-muted-foreground/60 text-2xs font-mono tabular-nums">L{r.level}</span>
                    </div>
                    <div className="text-muted-foreground text-2xs truncate leading-tight">
                      {meta} · {users}
                    </div>
                  </div>
                </button>
                <div
                  className={cn(
                    "absolute right-1 transition-opacity",
                    isSel ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                  )}
                >
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" className="text-muted-foreground size-7 hover:bg-transparent">
                        <MoreVertical className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => void duplicate(r)}>
                        <Copy className="size-4" />
                        {t("roles.duplicate", "Duplicate")}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem variant="destructive" disabled={r.isBuiltin} onClick={() => remove(r)}>
                        <Trash2 className="size-4" />
                        {t("roles.delete", "Delete role")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── right: editor ───────────────────────────────── */}
      {role && draft ? (
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6">
            <div className="mx-auto max-w-3xl">
              {/* basic info */}
              <div className="text-muted-foreground mb-3 text-xs font-medium tracking-wide uppercase">
                {t("roles.basicInfo", "Basic info")}
              </div>
              <div className="mb-6 flex flex-wrap gap-3.5">
                <div className="flex flex-col gap-1.5">
                  <Label className="text-muted-foreground text-xs">{t("roles.displayName", "Display name")}</Label>
                  <Input
                    id="rbac-role-display"
                    value={draft.displayName}
                    onChange={(e) => patchDraft((d) => ({ ...d, displayName: e.target.value }))}
                    className="w-56"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label className="text-muted-foreground text-xs">{t("roles.level", "Level")}</Label>
                  <Input
                    value={draft.level}
                    onChange={(e) => patchDraft((d) => ({ ...d, level: parseInt(e.target.value, 10) || 0 }))}
                    className="w-20 font-mono"
                  />
                </div>
                <div className="flex min-w-56 flex-1 flex-col gap-1.5">
                  <Label className="text-muted-foreground text-xs">{t("roles.description", "Description")}</Label>
                  <Input
                    value={draft.description}
                    onChange={(e) => patchDraft((d) => ({ ...d, description: e.target.value }))}
                  />
                </div>
              </div>

              <div className="bg-border my-6 h-px" />

              {/* permissions */}
              <div className="mb-1.5 flex items-baseline justify-between gap-3">
                <div className="text-base font-semibold">
                  {t("roles.permsTitle", "Permissions")}
                  <span className="text-muted-foreground ml-2 text-xs font-normal">{t("roles.permsHint")}</span>
                </div>
                <div className="text-muted-foreground text-sm tabular-nums">
                  {t("roles.summary", { n: grantedCount, pages: pagesCovered, total: totalPages })}
                </div>
              </div>
              <div className="text-muted-foreground bg-muted/50 mt-3 mb-2 flex gap-2.5 rounded-lg border p-2.5 text-xs leading-relaxed">
                {t("roles.note")}
              </div>

              {byCat.map(({ cat, groups }) => (
                <div key={cat} className="mt-5">
                  <div className="mb-2.5 flex items-center gap-3">
                    <span className="text-muted-foreground/60 text-2xs shrink-0 font-mono font-medium tracking-[0.14em] uppercase">
                      {t(`cat.${cat}`)}
                    </span>
                    <span aria-hidden className="bg-border h-px flex-1" />
                    {(() => {
                      const catPerms = groups.flatMap((g) => g.permissions);
                      const on = catPerms.filter((p) => draft.keys.has(p.key)).length;
                      return on > 0 ? (
                        <span className="text-muted-foreground/50 text-2xs shrink-0 font-mono tabular-nums">
                          {on}/{catPerms.length}
                        </span>
                      ) : null;
                    })()}
                  </div>
                  <div className="space-y-1">
                    {groups.map((g) => {
                      const gKeys = g.permissions.map((p) => p.key);
                      const on = gKeys.filter((k) => draft.keys.has(k)).length;
                      const checkState: boolean | "indeterminate" =
                        on === 0 ? false : on === gKeys.length ? true : "indeterminate";
                      const isExp = expanded.has(g.id);
                      return (
                        <div key={g.id} className={cn("overflow-hidden rounded-lg border", on > 0 && "border-input")}>
                          <div className="flex items-center gap-2.5 px-3 py-1.5">
                            <button
                              className="text-muted-foreground hover:bg-muted grid size-5 shrink-0 place-items-center rounded"
                              onClick={() => toggleExpand(g.id)}
                              aria-label="expand"
                            >
                              <ChevronRight className={cn("size-3.5 transition-transform", isExp && "rotate-90")} />
                            </button>
                            <Checkbox checked={checkState} onCheckedChange={() => toggleGroup(gKeys)} />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 text-sm font-medium">
                                {g.name}
                                <span className="text-muted-foreground/70 text-2xs font-mono font-normal">
                                  {g.route}
                                </span>
                                {g.warn && (
                                  <span className="text-2xs inline-flex items-center gap-1 text-amber-600 dark:text-amber-500">
                                    <TriangleAlert className="size-3" />
                                    {g.warn}
                                  </span>
                                )}
                              </div>
                            </div>
                            <span className="text-muted-foreground text-2xs shrink-0 tabular-nums">
                              {t("roles.functions", { on, total: gKeys.length })}
                            </span>
                          </div>
                          {isExp && (
                            <div className="bg-muted/40 grid border-t py-0.5 pr-3 pl-[3.25rem]">
                              {g.permissions.map((p) => (
                                <label
                                  key={p.key}
                                  className="flex cursor-pointer items-center gap-3 border-b border-dashed py-1.5 last:border-b-0"
                                >
                                  <Checkbox checked={draft.keys.has(p.key)} onCheckedChange={() => toggleKey(p.key)} />
                                  <span className="text-muted-foreground min-w-[7.5rem] font-mono text-xs">
                                    {p.key}
                                  </span>
                                  <span className="text-xs font-medium">{p.name}</span>
                                  {p.description && (
                                    <span className="text-muted-foreground text-xs">{p.description}</span>
                                  )}
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* footer */}
          <div className="flex items-center justify-between gap-3 border-t px-7 py-1.5">
            <div className="text-muted-foreground flex items-center gap-2 text-xs">
              {dirty && <span className="size-1.5 rounded-full bg-amber-500" />}
              {dirty ? t("roles.dirty") : t("roles.clean")}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => role && setDraft(fromRole(role))} disabled={!dirty}>
                {t("roles.revert", "Revert")}
              </Button>
              <Button size="sm" onClick={save} disabled={!dirty || updateRole.isPending}>
                {t("roles.save", "Save role")}
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="text-muted-foreground flex flex-1 items-center justify-center text-sm">{t("roles.empty")}</div>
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

      {/* new role dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("roles.new", "New role")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-1">
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("roles.newRoleName", "Name (machine key)")}</Label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="support"
                className="font-mono"
              />
            </div>
            <div className="grid gap-1.5">
              <Label className="text-muted-foreground text-xs">{t("roles.newRoleDisplay", "Display name")}</Label>
              <Input value={newDisplay} onChange={(e) => setNewDisplay(e.target.value)} placeholder="Support Agent" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewOpen(false)}>
              {t("actions.cancel", "Cancel")}
            </Button>
            <Button onClick={() => void createNew()} disabled={!newName.trim() || !newDisplay.trim()}>
              {t("actions.create", "Create")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
