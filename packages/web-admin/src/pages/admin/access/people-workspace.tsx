import { useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
  Clock3,
  Info,
  Network,
  Plus,
  Settings,
  ShieldCheck,
  SquarePen,
  Trash2,
  Workflow,
} from "lucide-react";

import type { RbacOrg } from "@aibuddy/common";
import { Avatar, AvatarFallback } from "@aibuddy/app/components/ui/avatar";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { Switch } from "@aibuddy/app/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { Tooltip, TooltipContent, TooltipTrigger } from "@aibuddy/app/components/ui/tooltip";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";

import {
  Empty,
  Modal,
  MoreMenu,
  ScrollArea,
  SearchField,
  selectedClass,
  useAccessData,
  useAccessText,
} from "./access-ui";
import {
  computeMemberAttention,
  computeMemberPermissions,
  getOrganizationPath,
  isInOrganization,
} from "./people-model";

export interface OrganizationWorkspaceProps {
  orgId: string;
  onSelect: (id: string) => void;
  onMember: (id: string) => void;
  onAdd: () => void;
  onRules: () => void;
  onEditor: (kind: "create" | "edit" | "move" | "delete", org?: RbacOrg, parentId?: string) => void;
}

export function OrganizationWorkspace({
  orgId,
  onSelect,
  onMember,
  onAdd,
  onRules,
  onEditor,
}: OrganizationWorkspaceProps) {
  const presentRole = useRolePresentation();
  const data = useAccessData(),
    text = useAccessText();
  const orgs = data.orgs.data ?? [],
    users = data.directory.data?.users ?? [],
    grants = data.directory.data?.grants ?? [];
  const roles = data.roles.data ?? [],
    rules = data.rules.data ?? [],
    org = orgs.find((node) => node.id === orgId);
  const [treeSearch, setTreeSearch] = useState(""),
    [search, setSearch] = useState(""),
    [include, setInclude] = useState(true);
  const [signal, setSignal] = useState("all"),
    [collapsed, setCollapsed] = useState<string[]>([]),
    [picker, setPicker] = useState(false);
  useEffect(() => {
    const ancestors = org?.path.split("/") ?? [];
    setCollapsed((previous) => previous.filter((id) => !ancestors.includes(id)));
  }, [org?.path]);
  const members = users.filter((user) => isInOrganization(user, orgId, orgs, include));
  const grantsByUser = new Map<string, typeof grants>();
  for (const grant of grants) grantsByUser.set(grant.userId, [...(grantsByUser.get(grant.userId) ?? []), grant]);
  const userGrants = (id: string) => grantsByUser.get(id) ?? [];
  const needsAttention = (user: (typeof users)[number]) =>
    user.status !== "active" ||
    !!computeMemberAttention(userGrants(user.id)) ||
    computeMemberPermissions(userGrants(user.id), roles).length === 0;
  const attention = members.filter((user) => needsAttention(user));
  const rows = members.filter(
    (user) =>
      `${user.name} ${user.email ?? ""} ${user.id} ${user.orgIds.map((id) => orgs.find((node) => node.id === id)?.name).join(" ")}`
        .toLowerCase()
        .includes(search.toLowerCase()) &&
      (signal === "all" || needsAttention(user)),
  );
  const applicable = rules.filter(
    (rule) =>
      rule.enabled && (rule.orgId === orgId || (rule.includeChildren && org?.path.split("/").includes(rule.orgId))),
  );
  const policyRoles = roles.filter(
    (role) => role.status === "active" && applicable.some((rule) => rule.roleId === role.id),
  );
  const descendants = orgs.filter((node) => node.id !== orgId && node.path.split("/").includes(orgId));
  function tree(parentId: string | null, depth = 0): ReactNode {
    return orgs
      .filter((node) => node.parentId === parentId)
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
      .filter(
        (node) =>
          !treeSearch ||
          orgs.some(
            (child) =>
              child.path.split("/").includes(node.id) && child.name.toLowerCase().includes(treeSearch.toLowerCase()),
          ),
      )
      .map((node) => {
        const children = orgs.some((child) => child.parentId === node.id),
          expanded = !collapsed.includes(node.id) || !!treeSearch;
        return (
          <div key={node.id}>
            <div
              className={`group my-0.5 flex h-9 min-w-0 items-center rounded-md px-1 ${node.id === orgId ? selectedClass : "hover:bg-muted"}`}
            >
              {Array.from({ length: depth }, (_, index) => (
                <span key={index} aria-hidden="true" className="w-3 shrink-0" />
              ))}
              <button
                aria-label={text(expanded ? "collapse" : "expand")}
                aria-expanded={children ? expanded : undefined}
                disabled={!children}
                className={`mr-0.5 flex size-5 shrink-0 items-center justify-center ${children ? "" : "invisible"}`}
                onClick={() =>
                  setCollapsed(expanded ? [...collapsed, node.id] : collapsed.filter((id) => id !== node.id))
                }
              >
                {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              </button>
              <button
                aria-pressed={node.id === orgId}
                title={node.name}
                className="h-full min-w-0 flex-1 truncate text-left text-xs"
                onClick={() => {
                  onSelect(node.id);
                  setPicker(false);
                }}
              >
                {node.name}
              </button>
              <span className="text-muted-foreground mx-1 text-[10px] tabular-nums">
                {users.filter((user) => isInOrganization(user, node.id, orgs)).length}
              </span>
              {data.canManage && (
                <MoreMenu
                  items={[
                    { label: text("addChild"), icon: Plus, onClick: () => onEditor("create", undefined, node.id) },
                    { label: text("editOrg"), icon: SquarePen, onClick: () => onEditor("edit", node) },
                    { label: text("moveOrg"), icon: ArrowRightLeft, onClick: () => onEditor("move", node) },
                    {
                      label: text("deleteOrg"),
                      icon: Trash2,
                      destructive: true,
                      onClick: () => onEditor("delete", node),
                      disabled:
                        children ||
                        users.some((user) => user.orgIds.includes(node.id)) ||
                        rules.some((rule) => rule.orgId === node.id),
                    },
                  ]}
                />
              )}
            </div>
            {children && expanded && tree(node.id, depth + 1)}
          </div>
        );
      });
  }
  const loadError = data.orgs.error ?? data.directory.error ?? data.roles.error ?? data.rules.error;
  if (loadError)
    return (
      <Empty
        error={loadError}
        retry={() => {
          void data.orgs.refetch();
          void data.directory.refetch();
          void data.roles.refetch();
          void data.rules.refetch();
        }}
      />
    );
  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col" data-testid="organization-workspace">
      <aside className="bg-muted/25 flex min-h-0 w-56 shrink-0 flex-col border-r px-2.5 pt-3.5 pb-2.5 max-md:h-14 max-md:w-full max-md:border-0 max-md:px-3 max-md:py-2">
        <div className="mb-3 flex h-7 shrink-0 items-center justify-between px-1.5 max-md:hidden">
          <span className="text-muted-foreground text-[11px] font-semibold">
            {text("people.organizationStructure")}
          </span>
          {data.canManage && (
            <Button
              size="icon"
              variant="ghost"
              className="size-6.5"
              aria-label={text("createOrg")}
              onClick={() => onEditor("create")}
            >
              <Plus className="size-3.5" />
            </Button>
          )}
        </div>
        <div className="px-0.5 pb-2.5 max-md:hidden">
          <SearchField value={treeSearch} onChange={setTreeSearch} placeholder={text("searchOrganizations")} />
        </div>
        <Button
          variant="ghost"
          className="hidden h-9 w-full justify-start text-xs max-md:flex"
          onClick={() => setPicker(true)}
        >
          <Network className="size-4" />
          <span className="min-w-0 flex-1 truncate text-left">
            {org ? getOrganizationPath(orgs, org.id) : text("people.organizationStructure")}
          </span>
          <ChevronDown className="size-4" />
        </Button>
        <ScrollArea
          memory="organization-tree"
          className="max-md:hidden"
          orientation="vertical"
          viewportClassName="px-0.5"
        >
          {tree(null)}
          {!orgs.length && (
            <Empty loading={data.orgs.isLoading} error={data.orgs.error} retry={() => void data.orgs.refetch()} />
          )}
        </ScrollArea>
        <p className="text-muted-foreground shrink-0 px-1.5 pt-3 text-[10px] leading-relaxed max-md:hidden">
          {text("people.treeNote")}
        </p>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-20 shrink-0 items-center justify-between gap-3 px-3">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-semibold tracking-tight" title={getOrganizationPath(orgs, orgId)}>
              {org?.name ?? text("organizationMembers")}
            </h1>
            <p className="text-muted-foreground mt-1.5 text-xs">
              {text("peopleRefresh.directCount", { count: users.filter((user) => user.orgIds.includes(orgId)).length })}{" "}
              ·{" "}
              {descendants.length
                ? text("people.childCount", { count: descendants.length })
                : text("peopleRefresh.noChildren")}
            </p>
          </div>
          {data.canManage && (
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="outline"
                size="icon-sm"
                disabled={!org}
                aria-label={text("peopleRefresh.settings")}
                onClick={() => onEditor("edit", org)}
              >
                <Settings className="size-4" />
              </Button>
              <Button
                size="sm"
                disabled={!org}
                title={text("people.addToOrganization", { name: org?.name ?? "" })}
                onClick={onAdd}
              >
                <Plus className="size-4" />
                {text("addMember")}
              </Button>
            </div>
          )}
        </header>
        <div className="h-20 shrink-0 px-3 pb-2">
          <div
            className={`flex h-full items-center gap-3 rounded-md border px-3 ${policyRoles.length ? "bg-muted/40 border-transparent" : "border-[var(--token-warning)]/30 bg-[var(--token-warning)]/5 text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]"}`}
          >
            {policyRoles.length ? (
              <Workflow className="text-muted-foreground size-5 shrink-0" />
            ) : (
              <AlertTriangle className="size-5 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <p
                className="truncate text-xs font-medium"
                title={policyRoles.map((role) => presentRole(role).name).join("、")}
              >
                {policyRoles.length ? (
                  <>
                    {text("people.automaticRoles")}{" "}
                    <strong>{policyRoles.map((role) => presentRole(role).name).join("、")}</strong>
                  </>
                ) : (
                  text("peopleRefresh.noRules")
                )}
              </p>
              <p
                className={`mt-1.5 line-clamp-2 text-[11px] leading-relaxed ${policyRoles.length ? "text-muted-foreground" : ""}`}
                title={applicable.map((rule) => rule.name).join("、")}
              >
                {policyRoles.length
                  ? applicable
                      .map(
                        (rule) =>
                          `${rule.orgId === orgId ? text("people.localRule") : text("people.inheritedRule", { name: orgs.find((node) => node.id === rule.orgId)?.name ?? "" })}${rule.includeChildren ? ` · ${text("includeChildren")}` : ""}`,
                      )
                      .join("；")
                  : text("peopleRefresh.noRulesHelp", { name: org?.name ?? "" })}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className={`h-8 shrink-0 text-xs ${policyRoles.length ? "" : "bg-background border-[var(--token-warning)]/40 text-inherit hover:bg-[var(--token-warning)]/10"}`}
              disabled={!org}
              onClick={onRules}
            >
              {text(!policyRoles.length && data.canManage ? "peopleRefresh.configure" : "people.viewRules")}
            </Button>
          </div>
        </div>
        <div className="grid h-24 shrink-0 grid-cols-[minmax(0,1fr)_auto] grid-rows-[2rem_2rem] items-center gap-x-3 px-3 py-2 xl:flex xl:h-18">
          <div className="col-span-2 min-w-0 xl:max-w-md xl:flex-1 [&>div]:min-w-0">
            <SearchField value={search} onChange={setSearch} placeholder={text("searchMembers")} />
          </div>
          <SegmentedControl
            value={signal}
            onChange={setSignal}
            className="w-fit shrink-0"
            options={[
              { value: "all", label: text("all"), badge: members.length },
              {
                value: "attention",
                label: text("peopleRefresh.attention"),
                badge: (
                  <span
                    className={
                      attention.length
                        ? "text-primary-foreground rounded-full bg-[var(--token-warning-dark)] px-1.5 dark:bg-[var(--token-warning)]"
                        : ""
                    }
                  >
                    {attention.length}
                  </span>
                ),
              },
            ]}
          />
          <label className="text-muted-foreground flex shrink-0 items-center justify-end gap-2 text-[11px] xl:ml-auto">
            <Switch
              checked={include && descendants.length > 0}
              disabled={!descendants.length}
              onCheckedChange={setInclude}
              size="sm"
            />
            {text("includeChildren")}
          </label>
        </div>
        <div className="flex min-h-0 flex-1 px-3 pb-1">
          <ScrollArea memory={`organization:${orgId}:${include}:${signal}:${search}`}>
            <div className="border-border/70 min-w-[680px] overflow-clip rounded-md border max-md:min-w-0">
              <Table
                data-dense
                className="table-fixed [&_td]:px-4 [&_td]:py-4 [&_td]:whitespace-normal max-md:[&_td]:border-0 max-md:[&_td]:p-0 [&_th]:px-4"
              >
                <TableHeader className="bg-muted/40 sticky top-0 z-10 max-md:hidden">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="w-[34%]">{text("member")}</TableHead>
                    <TableHead className="w-[18%]">{text("people.effectiveRoles")}</TableHead>
                    <TableHead className="w-[26%]">
                      <span className="flex items-center gap-1.5">
                        {text("peopleRefresh.access")}
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button aria-label={text("peopleRefresh.accessHelp")}>
                              <Info className="size-3" />
                            </button>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-64">{text("peopleRefresh.accessHelp")}</TooltipContent>
                        </Tooltip>
                      </span>
                    </TableHead>
                    <TableHead className="w-[16%]">{text("peopleRefresh.otherMemberships")}</TableHead>
                    <TableHead className="w-[6%]">
                      <span className="sr-only">{text("details")}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="max-md:block">
                  {rows.map((user) => {
                    const held = userGrants(user.id),
                      warning = computeMemberAttention(held),
                      roleIds = [...new Set(held.map((grant) => grant.roleId))],
                      capabilities = computeMemberPermissions(held, roles),
                      emptyRoles = roles.filter(
                        (role) =>
                          roleIds.includes(role.id) && !computeMemberPermissions([{ roleId: role.id }], roles).length,
                      );
                    const scopeOrgIds = user.orgIds.filter((id) =>
                        isInOrganization({ ...user, orgIds: [id] }, orgId, orgs, include),
                      ),
                      otherOrgIds = user.orgIds.filter((id) => !scopeOrgIds.includes(id));
                    return (
                      <TableRow
                        key={user.id}
                        className="max-md:border-border/50 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-2 max-md:gap-y-3 max-md:border-b max-md:px-3 max-md:py-4"
                      >
                        <TableCell className="max-md:col-start-1 max-md:row-start-1">
                          <div className="flex min-w-0 items-center gap-3">
                            <Avatar className="size-9 shrink-0">
                              <AvatarFallback className="bg-primary/10 text-primary text-xs">
                                {user.name
                                  .split(/\s+/)
                                  .map((part) => part[0])
                                  .slice(0, 2)
                                  .join("")
                                  .toUpperCase()}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <button
                                className="max-w-full truncate text-left text-sm font-medium hover:underline"
                                onClick={() => onMember(user.id)}
                              >
                                {user.name}
                              </button>
                              <p
                                className="text-muted-foreground mt-1 truncate text-[11px]"
                                title={user.email ?? user.id}
                              >
                                {user.email ?? user.id}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="max-md:col-span-2 max-md:row-start-2">
                          <div className="flex flex-wrap gap-1.5">
                            {roleIds.map((id) => (
                              <Badge
                                key={id}
                                variant="secondary"
                                className={`text-[11px] ${emptyRoles.some((role) => role.id === id) ? "text-muted-foreground border border-dashed bg-transparent" : ""}`}
                              >
                                {presentRole(roles.find((role) => role.id === id) ?? { id, name: id }).name}
                              </Badge>
                            ))}
                            {!roleIds.length && (
                              <span className="text-muted-foreground text-[11px]">{text("peopleRefresh.noRoles")}</span>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="max-md:col-span-2 max-md:row-start-3">
                          <button
                            className={`flex items-center gap-1.5 text-left text-xs font-medium hover:underline ${capabilities.length ? "text-primary" : "text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]"}`}
                            onClick={() => onMember(user.id)}
                          >
                            <span
                              className={`size-1.5 shrink-0 rounded-full ${capabilities.length ? "bg-primary" : "bg-[var(--token-warning-dark)] dark:bg-[var(--token-warning)]"}`}
                            />
                            {capabilities.length
                              ? text("peopleRefresh.capabilities", { count: capabilities.length })
                              : text("peopleRefresh.noCapabilities")}
                          </button>
                          <p className="text-muted-foreground mt-1 text-[11px] leading-relaxed">
                            {!capabilities.length && emptyRoles.length
                              ? text("peopleRefresh.emptyRoleHelp", {
                                  names: emptyRoles.map((role) => presentRole(role).name).join("、"),
                                  count: held.length,
                                })
                              : text("peopleRefresh.sourceCount", { count: held.length })}
                          </p>
                          {(user.status !== "active" || warning) && (
                            <Badge
                              variant="secondary"
                              className="mt-1.5 bg-[var(--token-warning)]/10 text-[10px] text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]"
                            >
                              {warning === "expiring" ? (
                                <Clock3 className="size-3" />
                              ) : (
                                <ShieldCheck className="size-3" />
                              )}
                              {text(user.status !== "active" ? "status.disabled" : `people.${warning}`)}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell className="max-md:col-span-2 max-md:row-start-4">
                          {otherOrgIds.length ? (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <button
                                  className="bg-muted/60 hover:bg-muted rounded-md px-2 py-1 text-[11px]"
                                  onClick={() => onMember(user.id)}
                                >
                                  {text("peopleRefresh.otherCount", { count: otherOrgIds.length })}
                                </button>
                              </TooltipTrigger>
                              <TooltipContent>
                                {otherOrgIds.map((id) => orgs.find((node) => node.id === id)?.name ?? id).join("、")}
                              </TooltipContent>
                            </Tooltip>
                          ) : (
                            <span className="text-muted-foreground text-xs">—</span>
                          )}
                        </TableCell>
                        <TableCell className="px-1! text-right max-md:col-start-2 max-md:row-start-1">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={text("peopleRefresh.viewMember", { name: user.name })}
                            onClick={() => onMember(user.id)}
                          >
                            <ChevronRight className="size-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
              {!rows.length && (
                <Empty
                  loading={data.directory.isLoading}
                  error={data.directory.error}
                  retry={() => void data.directory.refetch()}
                />
              )}
            </div>
          </ScrollArea>
        </div>
        <footer className="text-muted-foreground flex h-14 shrink-0 items-center justify-between gap-3 px-3 text-[10px]">
          <p className="flex min-w-0 items-center gap-2">
            <ShieldCheck className="size-3.5 shrink-0" />
            <span className="truncate">{text("people.footer")}</span>
          </p>
          <span className="shrink-0 max-md:hidden">
            {text("people.showing", { count: rows.length, total: members.length })}
          </span>
        </footer>
      </div>
      {picker && (
        <Modal title={text("people.organizationStructure")} onClose={() => setPicker(false)}>
          <SearchField value={treeSearch} onChange={setTreeSearch} placeholder={text("searchOrganizations")} />
          {data.canManage && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setPicker(false);
                onEditor("create");
              }}
            >
              <Plus className="size-4" />
              {text("createOrg")}
            </Button>
          )}
          {tree(null)}
        </Modal>
      )}
    </div>
  );
}
