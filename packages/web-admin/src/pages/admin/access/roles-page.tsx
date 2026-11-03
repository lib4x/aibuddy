import { useEffect, useState } from "react";
import {
  ChevronRight,
  CircleDot,
  LockKeyhole,
  Plus,
  ScanEye,
  ShieldCheck,
  SquarePen,
  UserRoundCheck,
  Workflow,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";

import {
  ADMIN_PERMISSION_DEPENDENCIES,
  expandAdminPermissions,
  removeAdminPermissions,
  type RbacChangeSet,
  type Role,
} from "@aibuddy/common";
import { Avatar, AvatarFallback } from "@aibuddy/app/components/ui/avatar";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { SaveButton } from "@aibuddy/app/components/ui/save-button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";
import { useSaveDraft } from "@aibuddy/web-admin/hooks/use-rbac";

import { PermissionDetail } from "./access-permission";
import {
  Choice,
  countDraftChanges,
  Empty,
  Field,
  Modal,
  ScrollArea,
  SearchField,
  selectedClass,
  useAccessData,
  useAccessMutation,
  useAccessText,
  Workspace,
} from "./access-ui";
import { capabilityGridClass, capabilityGroupHeadingClass, CapabilityItem } from "./capability-item";
import { OrganizationImpact } from "./people-impact";
import { RoleMetadataFields, type RoleMetadata } from "./role-metadata-fields";
import { computeRoleImpact, computeRolePermissionChanges, computeRolePermissions } from "./roles-model";

type RoleView = { search: string; group: string; filter: string; memberSearch: string };
type RoleForm = RoleMetadata & {
  kind: "create" | "edit";
  id: string;
  name: string;
  purpose: string;
  description: string;
  version: number;
};

export function RolesPage() {
  const data = useAccessData(),
    text = useAccessText(),
    { t } = useTranslation("rbac"),
    { navigate } = useRouter(),
    [params] = useSearchParams(),
    presentRole = useRolePresentation();
  const [selected, setSelected] = useState(params.get("role") ?? ""),
    [tab, setTab] = useState("permissions"),
    [views, setViews] = useState<Record<string, RoleView>>({});
  const [form, setForm] = useState<RoleForm>(),
    [detail, setDetail] = useState<string>(),
    [removal, setRemoval] = useState<{ roleId: string; keys: string[]; affected: string[] }>();
  const [optimistic, setOptimistic] = useState<{ roleId: string; draft: RbacChangeSet }>(),
    [preview, setPreview] = useState<{
      role: Role;
      keys: string[];
      version: number;
      draftTime: string;
      reason: string;
    }>();
  const roles = data.roles.data ?? [],
    role = roles.find((item) => item.id === selected) ?? roles[0],
    roleId = role?.id ?? "",
    display = role ? presentRole(role) : undefined;
  const groups = data.catalog.data ?? [],
    permissions = groups.flatMap((group) => group.permissions),
    directory = data.directory.data;
  const stored = data.draft.data?.draft,
    draft = optimistic?.roleId === roleId ? optimistic.draft : stored;
  const keys = role ? computeRolePermissions(role, draft) : [],
    live = role ? computeRolePermissions(role) : [];
  const added = keys.filter((key) => !live.includes(key)),
    removed = live.filter((key) => !keys.includes(key)),
    changed = added.length + removed.length > 0;
  const state = views[roleId] ?? {
    search: params.get("permission") ?? "",
    group: "all",
    filter: "all",
    memberSearch: "",
  };
  const updateView = (patch: Partial<RoleView>) =>
    setViews((previous) => ({ ...previous, [roleId]: { ...state, ...patch } }));
  const grants = directory?.grants.filter((grant) => grant.roleId === roleId) ?? [],
    members = directory?.users.filter((user) => grants.some((grant) => grant.userId === user.id)) ?? [];
  const save = useSaveDraft();
  const stale = !!stored && countDraftChanges(stored) > 0 && stored.baseVersion !== directory?.version;
  const unavailable =
    !data.canManage ||
    data.draft.isLoading ||
    !directory ||
    !!data.draft.error ||
    stale ||
    !!role?.isSystem ||
    role?.status !== "active";
  const busy = save.isPending || data.draft.isLoading || !directory || !!data.draft.error;
  const locked = unavailable || save.isPending;
  const permissionName = (key: string) =>
    t(`capability.${key.replaceAll(":", "_")}`, permissions.find((permission) => permission.key === key)?.name ?? key);
  useEffect(() => {
    const linkedRole = params.get("role"),
      linkedPermission = params.get("permission");
    if (linkedRole) setSelected(linkedRole);
    if (linkedRole && linkedPermission) {
      setTab("permissions");
      setViews((previous) => ({
        ...previous,
        [linkedRole]: { search: linkedPermission, group: "all", filter: "all", memberSearch: "" },
      }));
    }
  }, [params]);
  function persist(next: string[]) {
    if (!role || locked) return;
    const changes = computeRolePermissionChanges(
      role,
      next,
      stored && countDraftChanges(stored) ? stored.baseVersion : directory!.version,
    );
    setOptimistic({ roleId, draft: changes });
    save.mutate(
      { draft: changes, baseVersion: changes.baseVersion, roleId },
      {
        onSuccess: () => setOptimistic(undefined),
        onError: (error) => {
          setOptimistic(undefined);
          toast.error(error.message);
          void data.directory.refetch();
          if (data.canManage) void data.draft.refetch();
        },
      },
    );
  }
  function toggle(key: string, checked: boolean) {
    if (locked) return;
    const next = checked ? expandAdminPermissions([...keys, key]) : removeAdminPermissions(keys, [key]);
    const dependent = keys.filter((item) => !next.includes(item) && item !== key);
    if (!checked && dependent.length) {
      setRemoval({ roleId, keys: next, affected: dependent });
      return;
    }
    if (checked) {
      const prerequisites = next.filter((item) => !keys.includes(item) && item !== key);
      if (prerequisites.length)
        toast.info(text("addedDependencies", { names: prerequisites.map(permissionName).join("、") }));
    }
    persist(next);
  }
  const metadata = useAccessMutation(async () => {
    if (!form) return;
    if (form.kind === "create")
      return data.client.createRole({
        name: form.id,
        displayName: form.name.trim(),
        purpose: form.purpose.trim(),
        description: form.description.trim(),
        translations: form.translations,
        permissionKeys: [],
      });
    await data.client.updateRole(form.id, {
      displayName: form.name.trim(),
      purpose: form.purpose.trim(),
      description: form.description.trim(),
      translations: form.translations,
      configurationVersion: form.version,
    });
  });
  const discard = useAccessMutation(() => data.client.clearDraft(roleId));
  const submit = useAccessMutation(async () => {
    if (!preview || !data.canManage) return;
    return data.client.submitDraft(preview.reason.trim(), {
      roleId: preview.role.id,
      expectedDraftUpdatedAt: preview.draftTime,
    });
  });
  const previewStale =
    !!preview && (preview.version !== directory?.version || preview.draftTime !== data.draft.data?.updatedAt);
  const filtered = permissions.filter(
    (permission) =>
      (state.group === "all" || permission.groupId === state.group) &&
      (state.filter === "all" ||
        (state.filter === "granted" && keys.includes(permission.key)) ||
        (state.filter === "ungranted" && !keys.includes(permission.key)) ||
        (state.filter === "changed" && (added.includes(permission.key) || removed.includes(permission.key)))) &&
      `${permissionName(permission.key)} ${permission.key} ${t(`capabilityDescription.${permission.key.replaceAll(":", "_")}`, permission.description ?? "")}`
        .toLowerCase()
        .includes(state.search.trim().toLowerCase()),
  );
  const loadError =
    data.roles.error ?? data.catalog.error ?? data.directory.error ?? (data.canManage ? data.draft.error : null);
  function openForm(kind: "create" | "edit") {
    setForm({
      kind,
      id: kind === "create" ? `role_${crypto.randomUUID().replaceAll("-", "")}` : roleId,
      name: kind === "edit" ? role!.name : "",
      purpose: kind === "edit" ? (role!.purpose ?? "") : "",
      description: kind === "edit" ? role!.description : "",
      version: directory?.version ?? 0,
      translations: kind === "edit" ? structuredClone(role!.translations ?? {}) : {},
    });
  }
  return (
    <Workspace>
      <div className="flex min-h-0 flex-1 max-md:flex-col" data-testid="roles-workspace">
        <aside className="bg-muted/25 flex min-h-0 w-56 shrink-0 flex-col border-r px-2.5 pt-3.5 pb-2.5 max-md:h-28 max-md:w-full max-md:border-r-0 max-md:border-b max-md:py-2">
          <div className="mb-3 flex h-7 shrink-0 items-center justify-between px-1.5 max-md:mb-1">
            <span className="text-muted-foreground text-[11px] font-semibold">
              {text("roles")} <span className="ml-1 font-normal tabular-nums">{roles.length}</span>
            </span>
            {data.canManage && (
              <Button
                variant="ghost"
                size="icon"
                className="size-6.5"
                aria-label={text("createRole")}
                title={text("createRole")}
                disabled={!directory || metadata.isPending}
                onClick={() => openForm("create")}
              >
                <Plus className="size-3.5" />
              </Button>
            )}
          </div>
          <ScrollArea
            memory="roles-sidebar"
            orientation="both"
            viewportClassName="px-0.5"
            contentClassName="max-md:flex max-md:gap-1"
          >
            {roles.map((item) => (
              <button
                key={item.id}
                aria-pressed={item.id === roleId}
                title={presentRole(item).name}
                className={`my-0.5 flex h-9 w-full min-w-0 items-center gap-2 rounded-md px-3 text-left text-xs max-md:w-40 max-md:shrink-0 ${item.id === roleId ? selectedClass : "hover:bg-muted"}`}
                onClick={() => setSelected(item.id)}
              >
                <span className="min-w-0 flex-1 truncate">{presentRole(item).name}</span>
                {item.isSystem ? (
                  <LockKeyhole className="text-muted-foreground size-3.5 shrink-0" aria-label={text("systemRole")} />
                ) : (
                  <span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">
                    {text("memberCount", { count: item.userCount })}
                  </span>
                )}
              </button>
            ))}
            {!roles.length && (
              <Empty loading={data.roles.isLoading} error={data.roles.error} retry={() => void data.roles.refetch()} />
            )}
          </ScrollArea>
        </aside>
        <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 min-w-0 flex-1 flex-col gap-0">
          {loadError ? (
            <Empty
              error={loadError}
              retry={() => {
                void data.roles.refetch();
                void data.catalog.refetch();
                void data.directory.refetch();
              }}
            />
          ) : !role ? (
            <Empty loading={data.roles.isLoading} />
          ) : (
            <>
              <header className="grid h-36 shrink-0 grid-rows-[64px_40px_40px] px-3">
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex min-w-0 items-center gap-2">
                      <h1 className="truncate text-xl font-semibold tracking-tight">{display?.name}</h1>
                      <Badge variant="secondary" className="shrink-0 text-[10px]">
                        {text(role.isSystem ? "roleStudio.protectedRole" : "customRole")}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground mt-1 truncate text-[11px]" title={display?.purpose}>
                      {display?.purpose || text("roleStudio.noDescription")}
                    </p>
                  </div>
                  {data.canManage && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 shrink-0 text-xs"
                      disabled={role.isSystem || busy || metadata.isPending}
                      onClick={() => openForm("edit")}
                    >
                      <SquarePen className="size-3.5" />
                      {text("roleStudio.editPurpose")}
                    </Button>
                  )}
                </div>
                <div
                  className={`flex items-center gap-2 rounded-md px-3 text-[11px] ${stale || changed || (!role.isSystem && !live.length) ? "bg-[var(--token-warning)]/5 text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]" : "bg-muted/40 text-muted-foreground"}`}
                >
                  {role.isSystem ? (
                    <LockKeyhole className="size-3.5 shrink-0" />
                  ) : (
                    <ShieldCheck className="size-3.5 shrink-0" />
                  )}
                  <p className="line-clamp-2 leading-relaxed" title={display?.description}>
                    {stale
                      ? text("draftStale")
                      : role.isSystem
                        ? text("roleRefresh.protectedHelp")
                        : changed
                          ? text("roleRefresh.draftHelp")
                          : !live.length
                            ? text("roleRefresh.emptyHelp")
                            : display?.description || text("roleStudio.noDescription")}
                  </p>
                </div>
                <TabsList variant="line" className="h-10 gap-5 p-0">
                  <TabsTrigger value="permissions" className="px-0 text-xs">
                    {text("permissionConfiguration")}
                  </TabsTrigger>
                  <TabsTrigger value="members" className="px-0 text-xs">
                    {text("authorizedMembers")}
                  </TabsTrigger>
                </TabsList>
              </header>
              <TabsContent value={tab} className="mt-0 flex min-h-0 flex-1 flex-col">
                {tab === "permissions" ? (
                  <div
                    className="flex min-h-0 flex-1 flex-col"
                    role="tabpanel"
                    aria-label={text("permissionConfiguration")}
                  >
                    <div className="flex h-16 shrink-0 items-center gap-2.5 px-3 max-md:h-24 max-md:flex-wrap max-md:content-center max-md:[&>div:first-child]:basis-full">
                      <SearchField
                        value={state.search}
                        onChange={(search) => updateView({ search })}
                        placeholder={text("roleStudio.searchCapabilities")}
                      />
                      <Choice
                        value={state.filter}
                        onChange={(filter) => updateView({ filter })}
                        label={text("roleRefresh.filter")}
                        options={[
                          { value: "all", label: text("all") },
                          { value: "granted", label: text("roleRefresh.granted") },
                          { value: "ungranted", label: text("roleRefresh.ungranted") },
                          { value: "changed", label: text("roleRefresh.changed") },
                        ]}
                      />
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {text("roleStudio.capabilityCount", { count: keys.length })}
                      </Badge>
                      {changed && (
                        <span className="hidden shrink-0 items-center gap-1 text-[10px] text-[var(--token-warning-dark)] xl:flex dark:text-[var(--token-warning)]">
                          <CircleDot className="size-3" />
                          {text("roleStudio.unsubmitted")}
                        </span>
                      )}
                    </div>
                    <div className="h-10 shrink-0 px-3 pb-2">
                      <ScrollArea
                        memory={`role-groups:${roleId}`}
                        orientation="horizontal"
                        className="h-8 flex-none"
                        contentClassName="flex h-7 items-center gap-1"
                        viewportClassName="h-full"
                      >
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-pressed={state.group === "all"}
                          className={`h-7 px-2 text-[11px] ${state.group === "all" ? selectedClass : "text-muted-foreground"}`}
                          onClick={() => updateView({ group: "all" })}
                        >
                          {text("all")}
                        </Button>
                        {groups.map((group) => (
                          <Button
                            key={group.id}
                            size="sm"
                            variant="ghost"
                            aria-pressed={state.group === group.id}
                            className={`h-7 px-2 text-[11px] ${state.group === group.id ? selectedClass : "text-muted-foreground"}`}
                            onClick={() => updateView({ group: group.id })}
                          >
                            {t(`catalog.${group.id}`, group.name)}
                          </Button>
                        ))}
                      </ScrollArea>
                    </div>
                    <ScrollArea
                      memory={`role-permissions:${roleId}:${state.group}:${state.search}:${state.filter}`}
                      orientation="vertical"
                      viewportClassName="@container px-3 pb-2"
                    >
                      {groups
                        .filter((group) => filtered.some((permission) => permission.groupId === group.id))
                        .map((group) => (
                          <section key={group.id} className="pb-4" data-testid="role-permission-group">
                            <div className={capabilityGroupHeadingClass}>
                              <h2>{t(`catalog.${group.id}`, group.name)}</h2>
                              <span className="tabular-nums">
                                {
                                  filtered.filter(
                                    (permission) => permission.groupId === group.id && keys.includes(permission.key),
                                  ).length
                                }{" "}
                                / {filtered.filter((permission) => permission.groupId === group.id).length}
                              </span>
                            </div>
                            <div className={capabilityGridClass} data-testid="role-permission-grid">
                              {filtered
                                .filter((permission) => permission.groupId === group.id)
                                .map((permission) => (
                                  <CapabilityItem
                                    key={permission.key}
                                    permissionKey={permission.key}
                                    name={permissionName(permission.key)}
                                    description={t(
                                      `capabilityDescription.${permission.key.replaceAll(":", "_")}`,
                                      permission.description ?? "",
                                    )}
                                    onDetail={() => setDetail(permission.key)}
                                    testId="role-permission-item"
                                    selection={{
                                      id: `role-${roleId}-${permission.key}`,
                                      checked: keys.includes(permission.key),
                                      disabled: unavailable,
                                      pending: save.isPending,
                                      onChange: (checked) => toggle(permission.key, checked),
                                    }}
                                    change={
                                      added.includes(permission.key)
                                        ? "add"
                                        : removed.includes(permission.key)
                                          ? "remove"
                                          : undefined
                                    }
                                    dependency={
                                      keys.includes(permission.key) &&
                                      keys.some((key) =>
                                        (ADMIN_PERMISSION_DEPENDENCIES[key] ?? []).includes(permission.key),
                                      )
                                        ? {
                                            label: text("roleRefresh.prerequisite"),
                                            description: `${text("roleRefresh.prerequisite")}: ${keys
                                              .filter((key) =>
                                                (ADMIN_PERMISSION_DEPENDENCIES[key] ?? []).includes(permission.key),
                                              )
                                              .map(permissionName)
                                              .join(" · ")}`,
                                          }
                                        : undefined
                                    }
                                  />
                                ))}
                            </div>
                          </section>
                        ))}
                      {!filtered.length && <Empty loading={data.catalog.isLoading} />}
                    </ScrollArea>
                  </div>
                ) : (
                  <div className="flex min-h-0 flex-1 flex-col" role="tabpanel" aria-label={text("authorizedMembers")}>
                    <div className="flex h-16 shrink-0 items-center gap-2.5 px-3 max-md:h-24 max-md:flex-wrap max-md:content-center max-md:[&>div:first-child]:basis-full">
                      <SearchField
                        value={state.memberSearch}
                        onChange={(memberSearch) => updateView({ memberSearch })}
                        placeholder={text("searchMembers")}
                      />
                      <Badge variant="outline" className="shrink-0 text-[10px]">
                        {text("memberCount", { count: members.length })}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground flex h-10 shrink-0 items-center gap-2 px-3 pb-2 text-[11px]">
                      <ShieldCheck className="size-3.5 shrink-0" />
                      <span className="truncate">{text("roleRefresh.sourcesHelp")}</span>
                    </p>
                    <ScrollArea memory={`role-members:${roleId}:${state.memberSearch}`} viewportClassName="px-3 pb-2">
                      <div className="border-border/70 min-w-[560px] overflow-clip rounded-md border">
                        <Table
                          data-dense
                          className="table-fixed [&_td]:px-4 [&_td]:py-4 [&_td]:whitespace-normal [&_th]:px-4"
                        >
                          <TableHeader className="bg-muted/40 sticky top-0 z-10">
                            <TableRow className="hover:bg-transparent">
                              <TableHead className="w-[32%]">{text("member")}</TableHead>
                              <TableHead className="w-[40%]">{text("grantSources")}</TableHead>
                              <TableHead className="w-[20%]">{text("expiry")}</TableHead>
                              <TableHead className="w-[8%]">
                                <span className="sr-only">{text("details")}</span>
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {members
                              .filter((user) =>
                                `${user.name} ${user.email ?? ""} ${user.id}`
                                  .toLowerCase()
                                  .includes(state.memberSearch.trim().toLowerCase()),
                              )
                              .map((user) => {
                                const sources = grants.filter((grant) => grant.userId === user.id);
                                const open = () =>
                                  navigate(
                                    `/admin/access/people?member=${encodeURIComponent(user.id)}&org=${encodeURIComponent(user.orgIds[0] ?? "")}`,
                                  );
                                return (
                                  <TableRow key={user.id}>
                                    <TableCell>
                                      <div className="flex items-center gap-2.5">
                                        <Avatar className="size-8">
                                          <AvatarFallback className="bg-primary/10 text-primary text-[11px]">
                                            {user.name.slice(0, 2)}
                                          </AvatarFallback>
                                        </Avatar>
                                        <div className="min-w-0">
                                          <button
                                            className="max-w-full truncate text-left text-xs font-medium hover:underline"
                                            onClick={open}
                                          >
                                            {user.name}
                                          </button>
                                          <p className="text-muted-foreground mt-1 truncate text-[10px]">
                                            {user.email ?? user.id}
                                          </p>
                                        </div>
                                      </div>
                                    </TableCell>
                                    <TableCell>
                                      <div className="flex flex-wrap gap-1.5">
                                        {sources.map((source) => (
                                          <Badge key={source.id} variant="secondary" className="gap-1 text-[10px]">
                                            {source.source === "rule" ? (
                                              <Workflow className="size-3" />
                                            ) : (
                                              <UserRoundCheck className="size-3" />
                                            )}
                                            {source.source === "rule"
                                              ? (data.rules.data?.find((rule) => rule.id === source.ruleId)?.name ??
                                                text("roleStudio.organizationRule"))
                                              : text("manual")}
                                          </Badge>
                                        ))}
                                      </div>
                                    </TableCell>
                                    <TableCell className="text-muted-foreground text-xs">
                                      {sources.some((source) => !source.expiresAt)
                                        ? text("permanent")
                                        : new Date(
                                            Math.max(...sources.map((source) => Date.parse(source.expiresAt!))),
                                          ).toLocaleString()}
                                    </TableCell>
                                    <TableCell className="px-1! text-right">
                                      <Button
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={text("peopleRefresh.viewMember", { name: user.name })}
                                        onClick={open}
                                      >
                                        <ChevronRight className="size-4" />
                                      </Button>
                                    </TableCell>
                                  </TableRow>
                                );
                              })}
                          </TableBody>
                        </Table>
                        {!members.some((user) =>
                          `${user.name} ${user.email ?? ""} ${user.id}`
                            .toLowerCase()
                            .includes(state.memberSearch.trim().toLowerCase()),
                        ) && <Empty loading={data.directory.isLoading} />}
                      </div>
                    </ScrollArea>
                  </div>
                )}
              </TabsContent>
              <footer
                className="bg-muted/25 flex h-16 shrink-0 items-center justify-between gap-3 px-3"
                data-testid="role-footer"
              >
                <p
                  className={`min-w-0 truncate text-[11px] ${changed ? "text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]" : "text-muted-foreground"}`}
                >
                  {stale
                    ? text("draftStale")
                    : changed
                      ? text("roleStudio.changeCount", { added: added.length, removed: removed.length })
                      : text("roleStudio.liveCount", { count: live.length, members: members.length })}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                  {stale && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-xs"
                      onClick={() => navigate("/admin/access/changes")}
                    >
                      {text("roleStudio.reviewDrafts")}
                    </Button>
                  )}
                  {changed && data.canManage && (
                    <SaveButton
                      variant="ghost"
                      size="sm"
                      className="text-xs"
                      pending={discard.isPending}
                      label={text("roleStudio.discardRole")}
                      disabled={busy}
                      onClick={() => discard.mutate()}
                    />
                  )}
                  <Button
                    size="sm"
                    disabled={!changed || locked || !data.draft.data?.updatedAt}
                    className="text-xs"
                    onClick={() =>
                      setPreview({
                        role: structuredClone(role),
                        keys: [...keys],
                        version: directory!.version,
                        draftTime: data.draft.data!.updatedAt,
                        reason: "",
                      })
                    }
                  >
                    <ScanEye className="size-3.5" />
                    {text("roleStudio.previewImpact")}
                  </Button>
                </div>
              </footer>
            </>
          )}
        </Tabs>
      </div>
      {detail && (
        <PermissionDetail
          permissionKey={detail}
          onClose={() => setDetail(undefined)}
          roleContext={
            role
              ? {
                  name: role.name,
                  granted: keys.includes(detail),
                  change: added.includes(detail) ? "add" : removed.includes(detail) ? "remove" : undefined,
                }
              : undefined
          }
        />
      )}
      {removal && (
        <Modal
          title={text("removeDependencies")}
          onClose={() => setRemoval(undefined)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRemoval(undefined)}>
                {text("cancel")}
              </Button>
              <Button
                disabled={locked || removal.roleId !== roleId}
                onClick={() => {
                  persist(removal.keys);
                  setRemoval(undefined);
                }}
              >
                {text("confirm")}
              </Button>
            </>
          }
        >
          <p className="text-muted-foreground text-xs">{text("removeDependenciesHelp")}</p>
          <ul className="mt-4 space-y-2 text-sm">
            {removal.affected.map((key) => (
              <li key={key}>{permissionName(key)}</li>
            ))}
          </ul>
        </Modal>
      )}
      {form && (
        <Modal
          className="h-[min(680px,calc(100dvh-2rem))]"
          title={text(form.kind === "create" ? "createRole" : "roleStudio.editPurpose")}
          description={text("roleStudio.formHelp")}
          onClose={() => setForm(undefined)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setForm(undefined)}>
                {text("cancel")}
              </Button>
              <SaveButton
                pending={metadata.isPending}
                label={text(form.kind === "create" ? "roleStudio.createConfigure" : "roleStudio.savePurpose")}
                disabled={
                  !data.canManage || !form.name.trim() || (form.kind === "edit" && form.version !== directory?.version)
                }
                onClick={() =>
                  metadata.mutate(undefined, {
                    onSuccess: (result) => {
                      if (form.kind === "create" && result && typeof result === "object" && "id" in result) {
                        setSelected(String(result.id));
                        setTab("permissions");
                      }
                      setForm(undefined);
                    },
                  })
                }
              />
            </>
          }
        >
          <div className="space-y-5">
            <RoleMetadataFields value={form} onChange={(patch) => setForm({ ...form, ...patch })} />
            {countDraftChanges(stored) > 0 && (
              <p className="text-xs text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]">
                {text("roleStudio.metadataVersionHelp")}
              </p>
            )}
            {metadata.error && (
              <p role="alert" className="text-destructive text-xs">
                {metadata.error.message}
              </p>
            )}
          </div>
        </Modal>
      )}
      {preview && (
        <Modal
          wide
          className="h-[min(680px,calc(100dvh-2rem))]"
          title={text("roleStudio.previewTitle")}
          description={presentRole(preview.role).name}
          onClose={() => setPreview(undefined)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setPreview(undefined)}>
                {text("back")}
              </Button>
              <SaveButton
                pending={submit.isPending}
                label={text("roleStudio.submitApproval")}
                disabled={!data.canManage || !preview.reason.trim() || previewStale}
                onClick={() =>
                  submit.mutate(undefined, {
                    onSuccess: () => {
                      setPreview(undefined);
                      toast.info(text("roleStudio.submitted"));
                    },
                  })
                }
              />
            </>
          }
        >
          <div className="space-y-5">
            <p className="text-muted-foreground text-xs">{text("roleStudio.selectedRoleOnly")}</p>
            <div className="bg-muted/40 rounded-md p-4">
              <p className="text-xs font-medium">{text("roleStudio.roleChanges")}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {preview.keys
                  .filter((key) => !preview.role.permissionIds.includes(key))
                  .map((key) => (
                    <Badge variant="secondary" key={key}>
                      + {permissionName(key)}
                    </Badge>
                  ))}
                {preview.role.permissionIds
                  .filter((key) => !preview.keys.includes(key))
                  .map((key) => (
                    <Badge variant="secondary" className="text-destructive" key={key}>
                      − {permissionName(key)}
                    </Badge>
                  ))}
              </div>
            </div>
            {directory && (
              <OrganizationImpact items={computeRoleImpact(directory, roles, preview.role.id, preview.keys)} />
            )}
            {!members.length && <p className="text-muted-foreground text-xs">{text("roleStudio.noAffectedMembers")}</p>}
            <Field label={text("reason")}>
              <Textarea
                maxLength={500}
                value={preview.reason}
                onChange={(event) => setPreview({ ...preview, reason: event.target.value })}
              />
            </Field>
            {previewStale && (
              <p role="alert" className="text-destructive text-xs">
                {text("roleStudio.previewStale")}
              </p>
            )}
            {submit.error && (
              <p role="alert" className="text-destructive text-xs">
                {submit.error.message}
              </p>
            )}
          </div>
        </Modal>
      )}
    </Workspace>
  );
}
