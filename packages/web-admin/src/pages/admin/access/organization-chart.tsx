import { useMemo, useState } from "react";
import {
  Background,
  Handle,
  Position,
  ReactFlow,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
  type Viewport,
} from "@xyflow/react";
import {
  AlertTriangle,
  ArrowRightLeft,
  ChevronRight,
  Focus,
  Maximize,
  Minus,
  Network,
  Plus,
  SquarePen,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";

import { Avatar, AvatarFallback } from "@aibuddy/app/components/ui/avatar";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { useRolePresentation } from "@aibuddy/app/hooks/use-role-presentation";

import { Empty, MoreMenu, ScrollArea, SearchField, useAccessData, useAccessText } from "./access-ui";
import { computeOrganizationLayout } from "./organization-chart-model";
import { computeMemberAttention, computeMemberPermissions, getOrganizationPath } from "./people-model";
import type { OrganizationWorkspaceProps } from "./people-workspace";

import "@xyflow/react/dist/style.css";

export interface OrganizationChartMemory {
  viewport?: Viewport;
  collapsed: string[];
}
type OrganizationNode = Node<
  {
    name: string;
    count: number;
    attention: number;
    children: boolean;
    collapsed: boolean;
    onToggle: () => void;
    onOpen: () => void;
    onAttention: () => void;
  },
  "organization"
>;

function OrganizationCard({ data, selected }: NodeProps<OrganizationNode>) {
  const text = useAccessText();
  return (
    <div
      className={`card bg-card text-card-foreground h-16 w-60 rounded-xl px-3 py-2.5 ${selected ? "ring-primary ring-2" : ""}`}
    >
      <Handle type="target" position={Position.Left} className="invisible" />
      <button className="nodrag flex w-full items-center gap-2 text-left" onClick={data.onOpen} aria-pressed={selected}>
        <Network className="text-muted-foreground size-4 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-sm font-semibold" title={data.name}>
          {data.name}
        </span>
      </button>
      <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-muted-foreground">{text("peopleRefresh.directCount", { count: data.count })}</span>
        {data.attention > 0 && (
          <button
            className="nodrag flex items-center gap-1 text-[var(--token-warning-dark)] hover:underline dark:text-[var(--token-warning)]"
            onClick={(event) => {
              event.stopPropagation();
              data.onAttention();
            }}
          >
            <AlertTriangle className="size-3" />
            {text("orgChart.attention", { count: data.attention })}
          </button>
        )}
      </div>
      <Handle type="source" position={Position.Right} className="invisible" />
      {data.children && (
        <Button
          className="nodrag absolute top-1/2 -right-3 size-6 -translate-y-1/2 rounded-full"
          size="icon-sm"
          variant="outline"
          aria-label={text(data.collapsed ? "expand" : "collapse") + " " + data.name}
          onClick={data.onToggle}
        >
          {data.collapsed ? <Plus className="size-3" /> : <Minus className="size-3" />}
        </Button>
      )}
    </div>
  );
}
const nodeTypes = { organization: OrganizationCard };

export function OrganizationChart({
  orgId,
  onSelect,
  onMember,
  onAdd,
  onRules,
  onEditor,
  memory,
}: OrganizationWorkspaceProps & { memory: OrganizationChartMemory }) {
  const data = useAccessData(),
    text = useAccessText(),
    presentRole = useRolePresentation();
  const orgs = data.orgs.data ?? [],
    users = data.directory.data?.users ?? [],
    grants = data.directory.data?.grants ?? [],
    roles = data.roles.data ?? [];
  const [collapsed, setCollapsed] = useState(() =>
      memory.collapsed.filter(
        (id) =>
          id === orgId ||
          !orgs
            .find((node) => node.id === orgId)
            ?.path.split("/")
            .includes(id),
      ),
    ),
    [search, setSearch] = useState(""),
    [panel, setPanel] = useState(true),
    [attentionOnly, setAttentionOnly] = useState("all");
  const [flow, setFlow] = useState<ReactFlowInstance<OrganizationNode>>();
  const org = orgs.find((item) => item.id === orgId);
  const grantsByUser = new Map<string, typeof grants>();
  for (const grant of grants) grantsByUser.set(grant.userId, [...(grantsByUser.get(grant.userId) ?? []), grant]);
  const memberGrants = (id: string) => grantsByUser.get(id) ?? [];
  const attentionIds = new Set(
    users
      .filter(
        (user) =>
          user.status !== "active" ||
          !!computeMemberAttention(memberGrants(user.id)) ||
          !computeMemberPermissions(memberGrants(user.id), roles).length,
      )
      .map((user) => user.id),
  );
  const needsAttention = (id: string) => attentionIds.has(id);
  const layout = useMemo(() => computeOrganizationLayout(orgs, collapsed), [orgs, collapsed]);
  const nodes: OrganizationNode[] = orgs
    .filter((item) => layout.has(item.id))
    .map((item) => {
      const members = users.filter((user) => user.orgIds.includes(item.id));
      return {
        id: item.id,
        type: "organization",
        position: layout.get(item.id)!,
        selected: orgId === item.id,
        data: {
          name: item.name,
          count: members.length,
          attention: members.filter((member) => needsAttention(member.id)).length,
          children: orgs.some((child) => child.parentId === item.id),
          collapsed: collapsed.includes(item.id),
          onAttention: () => {
            onSelect(item.id);
            setPanel(true);
            setAttentionOnly("attention");
          },
          onOpen: () => {
            onSelect(item.id);
            setPanel(true);
          },
          onToggle: () =>
            setCollapsed((previous) => {
              const next = previous.includes(item.id)
                ? previous.filter((id) => id !== item.id)
                : [...previous, item.id];
              memory.collapsed = next;
              return next;
            }),
        },
      };
    });
  const edges = orgs
    .filter((item) => item.parentId && layout.has(item.id) && layout.has(item.parentId))
    .map((item) => ({
      id: item.id,
      source: item.parentId!,
      target: item.id,
      type: "smoothstep",
      className: "!stroke-border",
    }));
  const members = users.filter((user) => user.orgIds.includes(orgId));
  const visibleMembers =
    attentionOnly === "attention" ? members.filter((member) => needsAttention(member.id)) : members;
  const applicable = (data.rules.data ?? []).filter(
    (rule) =>
      rule.enabled &&
      (rule.orgId === orgId || (rule.includeChildren && org?.path.split("/").includes(rule.orgId))) &&
      roles.some((role) => role.id === rule.roleId && role.status === "active"),
  );
  async function locate(id: string) {
    const target = orgs.find((item) => item.id === id);
    const next = collapsed.filter((key) => key === id || !target?.path.split("/").includes(key));
    memory.collapsed = next;
    setCollapsed(next);
    onSelect(id);
    setPanel(true);
    // Fit after React Flow has measured newly expanded nodes.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => void flow?.fitView({ nodes: [{ id }], maxZoom: 1, duration: 250, padding: 0.4 })),
    );
  }
  const error = data.orgs.error ?? data.directory.error ?? data.roles.error ?? data.rules.error;
  if (error || !orgs.length)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="px-3">
          {data.canManage && (
            <Button size="sm" onClick={() => onEditor("create")}>
              <Plus className="size-4" />
              {text("createOrg")}
            </Button>
          )}
        </div>
        <Empty
          loading={data.orgs.isLoading || data.directory.isLoading}
          error={error}
          retry={() => {
            void data.orgs.refetch();
            void data.directory.refetch();
            void data.roles.refetch();
            void data.rules.refetch();
          }}
        />
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col" data-testid="organization-chart">
      <div className="bg-muted/15 relative min-h-48 min-w-0 flex-1">
        <ReactFlow<OrganizationNode>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onInit={setFlow}
          defaultViewport={memory.viewport}
          fitView={!memory.viewport}
          onMoveEnd={(_, viewport) => {
            memory.viewport = viewport;
          }}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          deleteKeyCode={null}
          minZoom={0.2}
          maxZoom={1.5}
          zoomOnDoubleClick={false}
          onNodeClick={(_, node) => {
            onSelect(node.id);
            setPanel(true);
            setAttentionOnly("all");
          }}
          proOptions={{ hideAttribution: true }}
        >
          <Background color="var(--border)" gap={20} />
        </ReactFlow>
        <div className="absolute top-3 left-3 z-10 w-56 max-w-[calc(100%-1.5rem)]">
          <SearchField value={search} onChange={setSearch} placeholder={text("searchOrganizations")} />
          {search.trim() && (
            <div className="bg-popover text-popover-foreground mt-1 rounded-md border p-1 shadow-md">
              <ScrollArea className="h-48" memory="organization-chart-search">
                {orgs
                  .filter((item) => item.name.toLowerCase().includes(search.trim().toLowerCase()))
                  .map((item) => (
                    <button
                      key={item.id}
                      className="hover:bg-muted w-full rounded-sm p-2 text-left text-xs"
                      onClick={() => {
                        void locate(item.id);
                        setSearch("");
                      }}
                    >
                      <span className="block font-medium">{item.name}</span>
                      <span className="text-muted-foreground block truncate text-[10px]">
                        {getOrganizationPath(orgs, item.id)}
                      </span>
                    </button>
                  ))}
                {!orgs.some((item) => item.name.toLowerCase().includes(search.trim().toLowerCase())) && <Empty />}
              </ScrollArea>
            </div>
          )}
        </div>
        <div className="bg-popover absolute bottom-3 left-3 flex items-center gap-1 rounded-md border p-1 shadow-sm">
          {[
            { label: "orgChart.zoomIn", icon: ZoomIn, action: () => flow?.zoomIn() },
            { label: "orgChart.zoomOut", icon: ZoomOut, action: () => flow?.zoomOut() },
            { label: "orgChart.fit", icon: Maximize, action: () => flow?.fitView({ padding: 0.2, duration: 250 }) },
            { label: "orgChart.locate", icon: Focus, action: () => locate(orgId) },
          ].map(({ label, icon: Icon, action }) => (
            <Button
              key={label}
              size="icon-sm"
              variant="ghost"
              title={text(label)}
              aria-label={text(label)}
              onClick={() => void action()}
            >
              <Icon className="size-4" />
            </Button>
          ))}
        </div>
      </div>
      {panel && org && (
        <aside
          className="bg-background flex min-h-0 w-80 shrink-0 flex-col border-l max-md:h-[45%] max-md:w-full max-md:border-t max-md:border-l-0 lg:w-96 xl:w-[420px] 2xl:w-112"
          data-testid="organization-chart-detail"
        >
          <header className="flex shrink-0 items-start justify-between gap-2 px-4 py-3">
            <div className="min-w-0">
              <p className="text-muted-foreground truncate text-[10px]" title={getOrganizationPath(orgs, orgId)}>
                {getOrganizationPath(orgs, orgId)}
              </p>
              <h2 className="mt-1 truncate text-lg font-semibold">{org.name}</h2>
              <p className="text-muted-foreground mt-1 text-xs">
                {text("peopleRefresh.directCount", { count: members.length })}
              </p>
            </div>
            <div className="flex items-center">
              {data.canManage && (
                <MoreMenu
                  items={[
                    { label: text("addChild"), icon: Plus, onClick: () => onEditor("create", undefined, orgId) },
                    { label: text("editOrg"), icon: SquarePen, onClick: () => onEditor("edit", org) },
                    { label: text("moveOrg"), icon: ArrowRightLeft, onClick: () => onEditor("move", org) },
                    {
                      label: text("deleteOrg"),
                      icon: Trash2,
                      destructive: true,
                      onClick: () => onEditor("delete", org),
                      disabled:
                        orgs.some((node) => node.parentId === orgId) ||
                        members.length > 0 ||
                        (data.rules.data ?? []).some((rule) => rule.orgId === orgId),
                    },
                  ]}
                />
              )}
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={text("orgChart.close")}
                onClick={() => setPanel(false)}
              >
                <X className="size-4" />
              </Button>
            </div>
          </header>
          <div className="shrink-0 px-4 pb-3">
            <div className={`rounded-md p-3 ${applicable.length ? "bg-muted/40" : "bg-[var(--token-warning)]/5"}`}>
              <p className="text-xs font-medium">
                {applicable.length ? text("people.automaticRoles") : text("peopleRefresh.noRules")}
              </p>
              <p className="text-muted-foreground mt-1 line-clamp-2 text-[11px]">
                {applicable.length
                  ? applicable.map((rule) => rule.name).join(" · ")
                  : text("peopleRefresh.noRulesHelp", { name: org.name })}
              </p>
              <Button size="sm" variant="link" className="mt-1 h-6 px-0 text-xs" onClick={onRules}>
                {text(applicable.length || !data.canManage ? "people.viewRules" : "peopleRefresh.configure")}
              </Button>
            </div>
          </div>
          <div className="flex h-10 shrink-0 items-center justify-between px-4">
            <SegmentedControl
              size="sm"
              value={attentionOnly}
              onChange={setAttentionOnly}
              options={[
                { value: "all", label: text("all"), badge: members.length },
                {
                  value: "attention",
                  label: text("orgChart.needsAttention"),
                  badge: members.filter((member) => needsAttention(member.id)).length,
                },
              ]}
            />
            {data.canManage && (
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onAdd}>
                <Plus className="size-3" />
                {text("addMember")}
              </Button>
            )}
          </div>
          <ScrollArea memory={`organization-chart-members:${orgId}`} viewportClassName="px-3 pb-3">
            {visibleMembers.map((member) => {
              const held = roles.filter(
                (role) => role.status === "active" && memberGrants(member.id).some((grant) => grant.roleId === role.id),
              );
              return (
                <button
                  key={member.id}
                  className="hover:bg-muted/40 my-1 flex w-full items-center gap-2 rounded-md p-2 text-left"
                  onClick={() => onMember(member.id)}
                >
                  <Avatar className="size-8">
                    <AvatarFallback className="text-[10px]">{member.name.slice(0, 2)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{member.name}</p>
                    <p className="text-muted-foreground mt-1 truncate text-[10px]">{member.email ?? member.id}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {held.map((role) => (
                        <Badge key={role.id} variant="secondary" className="text-[10px]">
                          {presentRole(role).name}
                        </Badge>
                      ))}
                    </div>
                    {needsAttention(member.id) && (
                      <p className="mt-1 flex items-center gap-1 text-[10px] text-[var(--token-warning-dark)] dark:text-[var(--token-warning)]">
                        <AlertTriangle className="size-3" />
                        {text("orgChart.needsAttention")}
                      </p>
                    )}
                  </div>
                  <ChevronRight className="text-muted-foreground size-3 shrink-0" />
                </button>
              );
            })}
            {!visibleMembers.length && <Empty />}
          </ScrollArea>
        </aside>
      )}
    </div>
  );
}
