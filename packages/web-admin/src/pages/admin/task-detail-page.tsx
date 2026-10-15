import { useState } from "react";
import { Ban, Bookmark, BookmarkCheck, Check, Copy, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { Button } from "@aibuddy/app/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import {
  useAdminTask,
  useAdminTaskLoadout,
  useAdminTaskSteps,
  useAdminTaskSubagents,
  useSetTaskBenchmark,
} from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

import { ForceAbortTaskDialog, type ForceAbortTarget } from "./components/force-abort-task-dialog";
import { BudgetPanel } from "./components/task-detail/budget-panel";
import { ContextPanel } from "./components/task-detail/context-panel";
import { EvalPanel } from "./components/task-detail/eval-panel";
import { InstructionsPanel, ToolsPanel } from "./components/task-detail/loadout-panel";
import { OverviewPanel } from "./components/task-detail/overview-panel";
import { StepsPanel } from "./components/task-detail/steps-panel";
import { SubagentsPanel } from "./components/task-detail/subagents-panel";
import { TaskHero } from "./components/task-detail/task-hero";
import { TokenTrendChart } from "./components/task-detail/token-trend-chart";

export function AdminTaskDetailPage({ id }: { id: string }) {
  const { t } = useTranslation("admin");
  const { data: task, isLoading } = useAdminTask(id);

  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") ?? "overview";
  function setTab(value: string) {
    setSearchParams(value === "overview" ? {} : { tab: value }, { replace: true });
  }

  // Lazy per-tab data — only fetched once the tab opens (enabled), and kept live
  // (poll) only while that tab is open AND the task is still active.
  // Steps power both the Steps tab table and the Overview token-trend chart, so
  // fetch them whenever either tab is open (the query is shared/cached).
  const steps = useAdminTaskSteps(id, {
    enabled: tab === "steps" || tab === "overview" || tab === "eval",
    poll: task?.isActive,
  });
  const subagents = useAdminTaskSubagents(id, { enabled: tab === "subagents", poll: task?.isActive });
  const loadout = useAdminTaskLoadout(id, {
    enabled: tab === "instructions" || tab === "tools",
    poll: task?.isActive,
  });
  const [copied, setCopied] = useState(false);
  const [abortTarget, setAbortTarget] = useState<ForceAbortTarget | null>(null);
  const canManage = useAdminAction("tasks.evaluate");
  const canAbort = useAdminAction("tasks.abort");
  const benchmarkMutation = useSetTaskBenchmark();

  function copyId() {
    void navigator.clipboard.writeText(id).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  if (isLoading || !task) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <NavPanelHeader
          left={
            <PageBreadcrumb
              items={[
                { label: t("sidebar.title"), href: "/admin/users" },
                { label: t("sidebar.tasks"), href: "/admin/tasks" },
                { label: isLoading ? t("tasks.detail.loading") : t("tasks.detail.notFound") },
              ]}
            />
          }
        />
        <div className="flex flex-1 items-center justify-center">
          {isLoading ? (
            <Loader2 className="text-muted-foreground size-6 animate-spin" />
          ) : (
            <p className="text-muted-foreground text-sm">{t("tasks.detail.notFound")}</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[
              { label: t("sidebar.title"), href: "/admin/users" },
              { label: t("sidebar.tasks"), href: "/admin/tasks" },
              { label: task.title || t("tasks.untitled") },
            ]}
          />
        }
        right={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="h-8"
              disabled={!canManage || benchmarkMutation.isPending}
              onClick={() => benchmarkMutation.mutate({ id: task.id, value: !task.isBenchmark })}
              title={t(task.isBenchmark ? "tasks.detail.benchmark.unset" : "tasks.detail.benchmark.set")}
            >
              {task.isBenchmark ? <BookmarkCheck className="size-4 text-amber-500" /> : <Bookmark className="size-4" />}
              {t("tasks.detail.benchmark.label")}
            </Button>
            <Button variant="ghost" size="sm" className="h-8" onClick={copyId}>
              {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
              {t("tasks.detail.copyId")}
            </Button>
            {task.isActive && canAbort && (
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive h-8"
                onClick={() => setAbortTarget({ id: task.id, title: task.title, ownerEmail: task.user?.email ?? null })}
              >
                <Ban className="size-4" />
                {t("tasks.forceAbortShort")}
              </Button>
            )}
          </div>
        }
      />

      <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1 gap-0">
        <div className="shrink-0 px-5 pt-1 pb-3">
          <TabsList variant="line" className="gap-6 p-0">
            {(
              [
                { value: "overview" },
                { value: "context" },
                { value: "eval" },
                { value: "steps", count: task.stepCount },
                { value: "subagents", count: task.subagentCount },
                { value: "instructions" },
                { value: "tools" },
              ] as { value: string; count?: number }[]
            ).map(({ value, count }) => (
              <TabsTrigger
                key={value}
                value={value}
                className="data-[state=active]:text-foreground flex-none rounded-none px-0 text-sm after:bottom-[-4px]"
              >
                {t(`tasks.detail.tabs.${value}`)}
                {count != null && count > 0 && (
                  <span className="bg-muted-foreground/20 text-2xs ml-1.5 rounded px-1 tabular-nums">{count}</span>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent
          value="overview"
          forceMount
          className="min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden"
        >
          <div className="space-y-6 px-4 pt-4 pb-6">
            <TaskHero task={task} />
            <OverviewPanel task={task} />
            <BudgetPanel task={task} steps={steps.data} />
            <TokenTrendChart steps={steps.data} loading={steps.isLoading} budget={task.budget} />
          </div>
        </TabsContent>
        <TabsContent value="context" forceMount className="min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden">
          <ContextPanel id={id} enabled={tab === "context"} poll={task.isActive} />
        </TabsContent>
        <TabsContent value="eval" forceMount className="min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden">
          <EvalPanel task={task} steps={steps.data} />
        </TabsContent>
        <TabsContent value="steps" forceMount className="min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden">
          <StepsPanel steps={steps.data} loading={steps.isLoading} />
        </TabsContent>
        <TabsContent
          value="subagents"
          forceMount
          className="min-h-0 flex-1 overflow-y-auto data-[state=inactive]:hidden"
        >
          <SubagentsPanel subagents={subagents.data} loading={subagents.isLoading} />
        </TabsContent>
        <TabsContent value="instructions" forceMount className="min-h-0 flex-1 data-[state=inactive]:hidden">
          <InstructionsPanel loadout={loadout.data} loading={loadout.isLoading} />
        </TabsContent>
        <TabsContent value="tools" forceMount className="min-h-0 flex-1 data-[state=inactive]:hidden">
          <ToolsPanel loadout={loadout.data} loading={loadout.isLoading} />
        </TabsContent>
      </Tabs>

      <ForceAbortTaskDialog target={abortTarget} onClose={() => setAbortTarget(null)} />
    </div>
  );
}
