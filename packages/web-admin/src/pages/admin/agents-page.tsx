import { useMemo, useState } from "react";
import { AlertCircle, Loader2, Plus, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@aibuddy/app/lib/utils";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { DataTable } from "@aibuddy/app/components/table";
import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useAllAgentList } from "@aibuddy/app/hooks/queries/use-agent";

import { AddAgentDialog, useAgentColumns } from "./components/agent-list-panel";

type StatusFilter = "all" | "active" | "inactive";

export function AgentsPage() {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const { data: agents, isLoading, error } = useAllAgentList();
  const [addOpen, setAddOpen] = useState(false);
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

  const STATUS_FILTERS: StatusFilter[] = ["all", "active", "inactive"];

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: t("sidebar.agents") }]}
          />
        }
        right={
          <div className="flex items-center gap-3">
            {agents && (
              <span className="text-muted-foreground text-xs">
                {t("agents.listCount", { active: activeCount, inactive: inactiveCount })}
              </span>
            )}
            <Button variant="outline" size="sm" className="h-8" onClick={() => setAddOpen(true)}>
              <Plus className="size-4" />
              {t("agents.addAgent")}
            </Button>
          </div>
        }
      />

      {/* Filter bar */}
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <div className="relative flex-shrink-0">
          <Search className="text-muted-foreground absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2" />
          <Input
            className="h-8 w-52 pl-8 text-xs"
            placeholder={t("agents.listSearch")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-1">
          {STATUS_FILTERS.map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              className={cn(
                "h-7 rounded-md px-2.5 text-xs font-medium transition-colors",
                statusFilter === s
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`agents.listFilter${s.charAt(0).toUpperCase()}${s.slice(1)}`)}
            </button>
          ))}
        </div>
      </div>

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
        <div className="flex min-h-0 flex-1 flex-col">
          <DataTable
            columns={columns}
            data={filteredAgents}
            storageKey="admin-agents"
            onRowClick={(row) => navigate(`/admin/agents/${row.original.id}`)}
          />
        </div>
      )}

      <AddAgentDialog open={addOpen} onOpenChange={setAddOpen} />
    </div>
  );
}
