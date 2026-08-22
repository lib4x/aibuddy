import { useMemo, useState } from "react";
import { AlertCircle, Loader2, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { DataTable } from "@aibuddy/app/components/table";
import { Button } from "@aibuddy/app/components/ui/button";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useAllAgentList } from "@aibuddy/app/hooks/queries/use-agent";
import { FilterBar, FilterBarLabel, FilterBarSearch } from "@aibuddy/web-admin/components/filter-bar";

import { useAgentColumns } from "./components/agent-list-panel";

type StatusFilter = "all" | "active" | "inactive";

export function AgentsPage() {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const { data: agents, isLoading, error } = useAllAgentList();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const columns = useAgentColumns();

  const activeCount = agents?.filter((a) => a.isActive).length ?? 0;
  const inactiveCount = agents?.filter((a) => !a.isActive).length ?? 0;

  const filteredAgents = useMemo(() => {
    if (!agents) return [];
    const q = search.toLowerCase();
    return agents.filter((a) => {
      const matchSearch = !q || a.name.toLowerCase().includes(q) || a.slug.toLowerCase().includes(q);
      const matchStatus =
        statusFilter === "all" || (statusFilter === "active" ? a.isActive : !a.isActive);
      return matchSearch && matchStatus;
    });
  }, [agents, search, statusFilter]);

  const statusOptions = useMemo(
    () =>
      (["all", "active", "inactive"] as StatusFilter[]).map((s) => ({
        value: s,
        label: t(`agents.listFilter${s.charAt(0).toUpperCase()}${s.slice(1)}`),
      })),
    [t],
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: t("sidebar.agents") }]}
          />
        }
        right={
          <Button variant="outline" size="sm" className="h-8" onClick={() => navigate("/admin/agents/new")}>
            <Plus className="size-4" />
            {t("agents.addAgent")}
          </Button>
        }
      />

      <FilterBar>
        <SegmentedControl value={statusFilter} onChange={setStatusFilter} options={statusOptions} />
        {agents && (
          <FilterBarLabel>
            {t("agents.listCount", { active: activeCount, inactive: inactiveCount })}
          </FilterBarLabel>
        )}
        <FilterBarSearch
          value={search}
          onChange={setSearch}
          placeholder={t("agents.listSearch")}
          className="ml-auto"
        />
      </FilterBar>

      {isLoading ? (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="text-muted-foreground size-6 animate-spin" />
        </div>
      ) : error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2">
          <AlertCircle className="text-destructive size-8" />
          <p className="text-destructive text-sm">{error.message}</p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col px-4 pt-0 pb-2">
          <DataTable
            columns={columns}
            data={filteredAgents}
            storageKey="admin-agents"
            onRowClick={(row) => navigate(`/admin/agents/${row.original.id}`)}
          />
        </div>
      )}
    </div>
  );
}
