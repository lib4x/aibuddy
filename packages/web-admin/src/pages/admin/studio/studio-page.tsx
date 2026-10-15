import { useMemo, useState } from "react";
import { AlertCircle, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { AgentAvatar } from "@aibuddy/app/components/agent-avatar";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { DataTable } from "@aibuddy/app/components/table";
import { Button } from "@aibuddy/app/components/ui/button";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useAllAgentList } from "@aibuddy/app/hooks/queries/use-agent";
import { useIsMobile } from "@aibuddy/app/hooks/use-mobile";
import { FilterBar, FilterBarSearch } from "@aibuddy/web-admin/components/filter-bar";

import { useAgentColumns } from "../components/agent-list-panel";

type StatusFilter = "all" | "active" | "inactive";

export function StudioPage() {
  const { t } = useTranslation("admin");
  const { t: ts } = useTranslation("studio");
  const { navigate } = useRouter();
  const { data: agents, isLoading, error } = useAllAgentList();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const isMobile = useIsMobile();
  const baseColumns = useAgentColumns();
  const columns = useMemo(
    () =>
      baseColumns.map((column) => {
        if (!("accessorKey" in column)) return column;
        if (column.accessorKey === "category") return { ...column, size: 112 };
        if (column.accessorKey === "modelId") return { ...column, size: 160 };
        if (column.accessorKey !== "name") return column;
        return {
          ...column,
          size: 0,
          cell: ({ row }: { row: { original: NonNullable<typeof agents>[number] } }) => {
            const agent = row.original;
            return (
              <div className="flex min-w-0 items-center gap-3 py-2">
                <Link
                  to={`/admin/studio/${agent.id}`}
                  aria-label={agent.name}
                  className="focus-visible:ring-ring shrink-0 rounded-full outline-none focus-visible:ring-2"
                >
                  <AgentAvatar
                    name={agent.name}
                    avatar={agent.avatar}
                    flat={!agent.isActive}
                    className="size-9 sm:size-10"
                  />
                </Link>
                <div className="min-w-0 flex-1 whitespace-normal">
                  <Link
                    to={`/admin/studio/${agent.id}`}
                    className="text-sm leading-6 font-semibold break-words hover:underline focus-visible:underline sm:text-base"
                  >
                    {agent.name}
                  </Link>
                  <p
                    className="text-muted-foreground mt-1 line-clamp-2 text-xs leading-relaxed break-words sm:text-sm"
                    title={agent.description ?? undefined}
                  >
                    {agent.description || t("agents.noDescription")}
                  </p>
                </div>
              </div>
            );
          },
        };
      }),
    [baseColumns, t],
  );

  const activeCount = agents?.filter((a) => a.isActive).length ?? 0;
  const inactiveCount = agents?.filter((a) => !a.isActive).length ?? 0;

  const filteredAgents = useMemo(() => {
    if (!agents) return [];
    const q = search.trim().toLowerCase();
    return agents.filter((a) => {
      const matchSearch = !q || a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q);
      const matchStatus = statusFilter === "all" || (statusFilter === "active" ? a.isActive : !a.isActive);
      return matchSearch && matchStatus;
    });
  }, [agents, search, statusFilter]);

  const statusOptions = useMemo(
    () =>
      (["all", "active", "inactive"] as StatusFilter[]).map((s) => ({
        value: s,
        label: t(`agents.listFilter${s.charAt(0).toUpperCase()}${s.slice(1)}`),
        badge: s === "all" ? (agents?.length ?? 0) : s === "active" ? activeCount : inactiveCount,
      })),
    [t, agents?.length, activeCount, inactiveCount],
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: ts("page.title") }]} />
        }
        right={
          <Button size="sm" className="h-8" onClick={() => navigate("/admin/studio/new")}>
            <Plus className="size-4" />
            {ts("page.newAgent")}
          </Button>
        }
      />

      {error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2">
          <AlertCircle className="text-destructive size-8" />
          <p className="text-destructive text-sm">{error.message}</p>
        </div>
      ) : (
        <div className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col px-4 pt-0 pb-2">
          <DataTable
            columns={columns}
            data={filteredAgents}
            storageKey="admin-studio-list-1"
            loading={isLoading}
            hiddenDataColumns={isMobile ? ["modelId", "tools"] : []}
            renderToolbar={(table) => (
              <FilterBar className="border-0 px-0 pt-3 pb-0">
                <SegmentedControl
                  value={statusFilter}
                  options={statusOptions}
                  onChange={(value) => {
                    setStatusFilter(value);
                    table.setPageIndex(0);
                  }}
                />
                <FilterBarSearch
                  value={search}
                  onChange={(value) => {
                    setSearch(value);
                    table.setPageIndex(0);
                  }}
                  placeholder={t("agents.listSearch")}
                  className="w-full max-w-none sm:ml-auto sm:w-64"
                />
              </FilterBar>
            )}
            onRowClick={(row) => navigate(`/admin/studio/${row.original.id}`)}
          />
        </div>
      )}
    </div>
  );
}
