import { useCallback, useState } from "react";
import { AlertCircle, Loader2, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Island } from "@/components/layout/island";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { DataTable } from "@/components/table";
import { Button } from "@/components/ui/button";
import { useRouter } from "@/context/router-context";
import { useAgentList } from "@/hooks/queries/use-agent";

import { AddAgentDialog, AgentDeleteDialog, useAgentColumns } from "./components/agent-list-panel";

export function AgentsPage() {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const { data: agents, isLoading, error } = useAgentList();
  const [addOpen, setAddOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const onDelete = useCallback((id: string) => setDeleteId(id), []);
  const columns = useAgentColumns(onDelete);

  return (
    <Island className="flex flex-1 flex-col">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: t("sidebar.agents") }]}
          />
        }
        right={
          <Button variant="outline" size="sm" className="h-8" onClick={() => setAddOpen(true)}>
            <Plus className="size-4" />
            {t("agents.addAgent")}
          </Button>
        }
      />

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
            data={agents ?? []}
            storageKey="admin-agents"
            onRowClick={(row) => navigate(`/admin/agents/${row.original.id}`)}
          />
        </div>
      )}

      <AddAgentDialog open={addOpen} onOpenChange={setAddOpen} />
      <AgentDeleteDialog agentId={deleteId} onClose={() => setDeleteId(null)} />
    </Island>
  );
}
