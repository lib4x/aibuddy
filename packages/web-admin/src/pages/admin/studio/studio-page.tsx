import { Plus, Wand2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Agent } from "@aibuddy/common";
import { AgentAvatar } from "@aibuddy/app/components/agent-avatar";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { useRouter } from "@aibuddy/app/context/router-context";
import { useAllAgentList } from "@aibuddy/app/hooks/queries/use-agent";
import { cn } from "@aibuddy/app/lib/utils";

function AgentCard({ agent }: { agent: Agent }) {
  const { t } = useTranslation("studio");
  const { navigate } = useRouter();

  const toolLabel =
    !agent.tools || agent.tools.includes("*")
      ? t("agentCard.toolsAll")
      : t("agentCard.tools", { count: agent.tools.length });

  return (
    <button
      type="button"
      className={cn(
        "card flex flex-col gap-3 rounded-xl p-4 text-left transition-colors",
        "hover:bg-accent/50 cursor-pointer",
      )}
      onClick={() => navigate(`/admin/studio/${agent.id}`)}
    >
      <div className="flex items-start gap-3">
        <AgentAvatar name={agent.name} avatar={agent.avatar} size="default" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold">{agent.name}</span>
            {!agent.isActive && (
              <Badge variant="outline" className="text-2xs text-muted-foreground shrink-0">
                inactive
              </Badge>
            )}
          </div>
          <p className="text-muted-foreground line-clamp-2 text-xs leading-snug">
            {agent.description ?? t("agentCard.noDescription")}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1.5">
        <Badge variant="outline" className="text-2xs text-muted-foreground">
          {toolLabel}
        </Badge>
        {agent.skillCount > 0 && (
          <Badge variant="outline" className="text-2xs text-muted-foreground">
            {agent.skillCount} skills
          </Badge>
        )}
      </div>
    </button>
  );
}

export function StudioPage() {
  const { t } = useTranslation("studio");
  const { navigate } = useRouter();
  const { data: agents, isLoading } = useAllAgentList();

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb items={[{ label: "Admin", href: "/admin/users" }, { label: t("page.title") }]} />
        }
        right={
          <Button variant="outline" size="sm" className="h-8" onClick={() => navigate("/admin/agents/new")}>
            <Plus className="size-4" />
            {t("page.newAgent")}
          </Button>
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-5">
          <div className="mb-6 flex items-center gap-3">
            <div className="bg-primary/10 flex size-9 items-center justify-center rounded-lg">
              <Wand2 className="text-primary size-5" />
            </div>
            <div>
              <h1 className="text-base font-semibold">{t("page.title")}</h1>
              <p className="text-muted-foreground text-xs">{t("page.subtitle")}</p>
            </div>
          </div>

          {isLoading ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-28 w-full rounded-xl" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(agents ?? []).map((agent) => (
                <AgentCard key={agent.id} agent={agent} />
              ))}
            </div>
          )}
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
